package io.github.odinelad.multimodel;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.RemoteException;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.browser.trusted.TrustedWebActivityCallbackRemote;

import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import com.google.androidbrowserhelper.locationdelegation.LocationDelegationExtraCommandHandler;
import com.google.androidbrowserhelper.trusted.ExtraCommandHandler;

/*
 * Location for the page, answered by the app itself (Chrome delegates geolocation to the TWA app).
 *
 * Replaces the location part of Google's locationdelegation library 1.1.2, which made the page wait
 * until its timeout ("couldn't get your location in time"):
 *  - errors were sent to Chrome as "onNewErrorAvailable", but Chrome listens for "onNewLocationError",
 *    so Chrome never heard about any error;
 *  - updates were stopped as soon as Android reported location as temporarily unavailable (common indoors),
 *    and that error was the one Chrome never received;
 *  - the permission check always opened an activity from the background, which Android blocks.
 *
 * Here: the last known position is sent at once, then a fresh one (fused provider, and Android's own
 * network/GPS providers as a fallback). Updates keep running until Chrome says stop. Errors use Chrome's name.
 * The library is still used only to ask for the permission when it was never granted.
 */
public class LocationHandler implements ExtraCommandHandler {
    // Names Chrome uses (TrustedWebActivityClient, InstalledWebappGeolocationBridge)
    private static final String CHECK = "checkAndroidLocationPermission";
    private static final String START = "startLocation";
    private static final String STOP = "stopLocation";
    private static final String RESULT = "locationPermissionResult";
    private static final String ON_LOCATION = "onNewLocationAvailable";
    private static final String ON_ERROR = "onNewLocationError";

    private final LocationDelegationExtraCommandHandler lib = new LocationDelegationExtraCommandHandler();
    private final Handler main = new Handler(Looper.getMainLooper());

    private TrustedWebActivityCallbackRemote client;
    private FusedLocationProviderClient fused;
    private LocationCallback fusedCb;
    private CancellationTokenSource cts;
    private LocationManager lm;
    private LocationListener lmCb;
    private Runnable errorTimer;
    private boolean gotFix;

    static boolean granted(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean fine(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @NonNull
    @Override
    public Bundle handleExtraCommand(Context context, String commandName, Bundle args,
                                     @Nullable TrustedWebActivityCallbackRemote callback) {
        Context app = context.getApplicationContext();
        if (CHECK.equals(commandName)) {
            if (callback == null) return result(false);
            if (!granted(app)) return lib.handleExtraCommand(context, commandName, args, callback);
            Bundle answer = new Bundle();
            answer.putBoolean(RESULT, true);
            main.post(() -> send(callback, CHECK, answer));
            return result(true);
        }
        if (START.equals(commandName)) {
            if (callback == null) return result(false);
            boolean high = args != null && args.getBoolean("enableHighAccuracy");
            main.post(() -> start(app, callback, high));
            return result(true);
        }
        if (STOP.equals(commandName)) {
            main.post(this::stop);
            return result(true);
        }
        return result(false);
    }

    private static Bundle result(boolean ok) {
        Bundle b = new Bundle();
        b.putBoolean(EXTRA_COMMAND_SUCCESS, ok);
        return b;
    }

    // Runs on the main thread
    private void start(Context c, TrustedWebActivityCallbackRemote callback, boolean high) {
        stop();
        client = callback;
        gotFix = false;
        if (!granted(c)) {
            error("Location permission not granted");
            return;
        }
        lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        boolean gps = enabled(LocationManager.GPS_PROVIDER);
        boolean net = enabled(LocationManager.NETWORK_PROVIDER);

        // 1. Last known position right away, if it is recent
        Location last = null;
        if (lm != null) {
            for (String p : new String[]{LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    Location l = lm.getLastKnownLocation(p);
                    if (l != null && (last == null || l.getTime() > last.getTime())) last = l;
                } catch (SecurityException | IllegalArgumentException e) { /* provider missing */ }
            }
        }
        if (last != null) deliverRecent(last);

        // 2. Fused provider (Google Play services): last location, a fresh fix, and updates
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS) {
            try {
                fused = LocationServices.getFusedLocationProviderClient(c);
                int prio = high && fine(c) ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY;
                fused.getLastLocation().addOnSuccessListener(l -> deliverRecent(l));
                cts = new CancellationTokenSource();
                fused.getCurrentLocation(prio, cts.getToken()).addOnSuccessListener(l -> { if (l != null) deliver(l); });
                fusedCb = new LocationCallback() {
                    @Override
                    public void onLocationResult(@NonNull LocationResult r) {
                        Location l = r.getLastLocation();
                        if (l != null) deliver(l);
                    }
                    // No stop on "temporarily unavailable": keep waiting for a fix
                };
                LocationRequest req = new LocationRequest.Builder(prio, 1000).build();
                fused.requestLocationUpdates(req, fusedCb, Looper.getMainLooper());
            } catch (SecurityException | IllegalStateException e) {
                fused = null;
            }
        }

        // 3. Android's own providers as a fallback (phones without Play services, or fused failing)
        if (lm != null && (net || gps)) {
            lmCb = this::deliver;
            try {
                if (net) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 1000, 0, lmCb, Looper.getMainLooper());
                if (gps && fine(c)) lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, lmCb, Looper.getMainLooper());
            } catch (SecurityException | IllegalArgumentException e) { /* provider missing */ }
        }

        // Location switched off: tell the page now instead of letting it wait
        if (!gps && !net && !gotFix) {
            error("Location services are off");
            return;
        }
        // No position at all after 20 s: report it, so the page shows an answer and not an endless wait
        errorTimer = () -> { if (!gotFix) error("No location fix"); };
        main.postDelayed(errorTimer, 20000);
    }

    private boolean enabled(String p) {
        try { return lm != null && lm.isProviderEnabled(p); } catch (RuntimeException e) { return false; }
    }

    // A cached position is sent only when recent: an old one (another town, hours ago) would be taken as current
    private void deliverRecent(Location l) {
        if (l == null) return;
        long ageMs = (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1000000L;
        if (ageMs >= 0 && ageMs <= 120000) deliver(l);
    }

    private void deliver(Location l) {
        if (client == null || l == null) return;
        gotFix = true;
        Bundle b = new Bundle();
        b.putDouble("latitude", l.getLatitude());
        b.putDouble("longitude", l.getLongitude());
        b.putLong("timeStamp", l.getTime());
        if (l.hasAltitude()) b.putDouble("altitude", l.getAltitude());
        if (l.hasAccuracy()) b.putDouble("accuracy", l.getAccuracy());
        if (l.hasBearing()) b.putDouble("bearing", l.getBearing());
        if (l.hasSpeed()) b.putDouble("speed", l.getSpeed());
        send(client, ON_LOCATION, b);
    }

    private void error(String msg) {
        if (client == null) return;
        Bundle b = new Bundle();
        b.putString("message", msg);
        send(client, ON_ERROR, b);
    }

    private void send(TrustedWebActivityCallbackRemote cb, String name, Bundle b) {
        try {
            cb.runExtraCallback(name, b);
        } catch (RemoteException e) {
            if (cb == client) stop(); // Chrome went away
        }
    }

    // Runs on the main thread
    private void stop() {
        if (errorTimer != null) { main.removeCallbacks(errorTimer); errorTimer = null; }
        if (cts != null) { cts.cancel(); cts = null; }
        if (fused != null && fusedCb != null) fused.removeLocationUpdates(fusedCb);
        fused = null; fusedCb = null;
        if (lm != null && lmCb != null) {
            try { lm.removeUpdates(lmCb); } catch (RuntimeException e) { /* ignore */ }
        }
        lmCb = null;
        client = null;
    }
}
