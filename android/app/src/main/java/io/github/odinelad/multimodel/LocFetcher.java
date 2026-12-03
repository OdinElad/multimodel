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
import android.os.SystemClock;

import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;

import java.util.Locale;

/*
 * Gets the phone's position directly from Android, without the browser (2.1.7).
 * Runs on the main thread. Two sources in parallel, the first usable fix wins:
 *  - Google's fused provider (getCurrentLocation; may return a recent stored fix not older than maxAgeMs)
 *  - Android's own LocationManager (last known fix not older than maxAgeMs, then network and GPS updates)
 * After timeoutMs with no fix it reports null. Every step is written to a short diagnostic text
 * (no position in it) so the page can show what Android returned.
 */
final class LocFetcher {
    interface Done { void done(Location loc, String diag); }

    private final Context c;
    private final long timeoutMs, maxAgeMs;
    private final boolean high;
    private final Done cb;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final StringBuilder diag = new StringBuilder();
    private final long t0 = SystemClock.elapsedRealtime();

    private boolean finished;
    private CancellationTokenSource cts;
    private LocationManager lm;
    private LocationListener lmCb;
    private Runnable timer;

    LocFetcher(Context c, long timeoutMs, long maxAgeMs, boolean high, Done cb) {
        this.c = c.getApplicationContext();
        this.timeoutMs = timeoutMs;
        this.maxAgeMs = maxAgeMs;
        this.high = high;
        this.cb = cb;
    }

    static boolean granted(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean fine(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean gmsOk(Context c) {
        try {
            return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS;
        } catch (RuntimeException e) {
            return false;
        }
    }

    static boolean providerOn(Context c, String p) {
        try {
            LocationManager m = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
            return m != null && m.isProviderEnabled(p);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Any location provider switched on (GPS or network). */
    static boolean anyOn(Context c) {
        return providerOn(c, LocationManager.GPS_PROVIDER) || providerOn(c, LocationManager.NETWORK_PROVIDER);
    }

    private void note(String s) {
        if (diag.length() > 0) diag.append(',');
        diag.append(s);
    }

    private String secs() {
        return String.format(Locale.US, "%.1fs", (SystemClock.elapsedRealtime() - t0) / 1000.0);
    }

    private static long ageSec(Location l) {
        return (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1000000000L;
    }

    void start() {
        boolean fineOk = fine(c);
        note("perm:" + (fineOk ? "fine" : granted(c) ? "coarse" : "none"));
        boolean gps = providerOn(c, LocationManager.GPS_PROVIDER);
        boolean net = providerOn(c, LocationManager.NETWORK_PROVIDER);
        note("gps:" + (gps ? 1 : 0));
        note("net:" + (net ? 1 : 0));
        int gms;
        try { gms = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c); } catch (RuntimeException e) { gms = -1; }
        note("gms:" + gms);
        if (!granted(c)) { finish(null, "noperm"); return; }

        timer = () -> finish(null, "timeout");
        main.postDelayed(timer, timeoutMs);

        // 1. LocationManager: newest stored fix (its age is always noted, the fix is used only when recent)
        lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        Location last = null;
        String lastP = null;
        if (lm != null) {
            for (String p : new String[]{LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    Location l = lm.getLastKnownLocation(p);
                    if (l != null && (last == null || l.getElapsedRealtimeNanos() > last.getElapsedRealtimeNanos())) { last = l; lastP = p; }
                } catch (SecurityException | IllegalArgumentException e) { /* provider missing */ }
            }
        }
        if (last == null) note("lmlast:none");
        else {
            note("lmlast:" + lastP + ":" + ageSec(last) + "s");
            if (ageSec(last) * 1000 <= maxAgeMs) { finish(last, "src:lmlast"); return; }
        }

        // 2. Fused provider (Google Play services)
        if (gms == ConnectionResult.SUCCESS) {
            try {
                FusedLocationProviderClient fused = LocationServices.getFusedLocationProviderClient(c);
                CurrentLocationRequest req = new CurrentLocationRequest.Builder()
                        .setPriority(high && fineOk ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY)
                        .setMaxUpdateAgeMillis(maxAgeMs)
                        .setDurationMillis(timeoutMs)
                        .build();
                cts = new CancellationTokenSource();
                fused.getCurrentLocation(req, cts.getToken())
                        .addOnSuccessListener(l -> {
                            if (finished) return;
                            if (l == null) { note("fused:null:" + secs()); return; }
                            finish(l, "src:fused");
                        })
                        .addOnFailureListener(e -> {
                            if (!finished) note("fused:err:" + e.getClass().getSimpleName());
                        });
            } catch (RuntimeException e) {
                note("fused:ex:" + e.getClass().getSimpleName());
            }
        } else {
            note("fused:skip");
        }
        if (finished) return;

        // 3. Android's own providers, in parallel
        if (lm != null) {
            lmCb = new LocationListener() {
                @Override public void onLocationChanged(Location l) {
                    if (l != null) finish(l, "src:lm" + l.getProvider());
                }
                // Implemented explicitly: on Android 10 and older these methods have no default body
                @Override public void onStatusChanged(String p, int s, Bundle b) { }
                @Override public void onProviderEnabled(String p) { }
                @Override public void onProviderDisabled(String p) { }
            };
            // Registered even while a provider looks off: right after Google's "turn on" dialog Android can
            // still report it off for a moment, and a registered listener starts receiving as soon as it is on.
            try {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 1000, 0, lmCb, Looper.getMainLooper());
            } catch (SecurityException | IllegalArgumentException e) {
                note("lmnet:ex:" + e.getClass().getSimpleName());
            }
            if (fineOk) {
                try {
                    lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, lmCb, Looper.getMainLooper());
                } catch (SecurityException | IllegalArgumentException e) {
                    note("lmgps:ex:" + e.getClass().getSimpleName());
                }
            }
        }
    }

    void cancel() {
        if (finished) return;
        finished = true;
        cleanup();
    }

    private void cleanup() {
        if (timer != null) { main.removeCallbacks(timer); timer = null; }
        if (cts != null) { cts.cancel(); cts = null; }
        if (lm != null && lmCb != null) {
            try { lm.removeUpdates(lmCb); } catch (RuntimeException e) { /* ignore */ }
        }
        lmCb = null;
    }

    private void finish(Location l, String how) {
        if (finished) return;
        finished = true;
        cleanup();
        note(how);
        if (l != null) {
            note("age:" + Math.max(0, ageSec(l)) + "s");
            if (l.hasAccuracy()) note("acc:" + Math.round(l.getAccuracy()) + "m");
        }
        note("t:" + secs());
        cb.done(l, diag.toString());
    }
}
