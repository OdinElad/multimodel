package io.github.odinelad.multimodel;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.location.Location;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.ProgressBar;

import com.google.android.gms.common.api.ResolvableApiException;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;

import java.util.Locale;

/*
 * Opened from the web page (tahazit://location, app 2.1.7+) when the user taps "detect my location".
 * The browser's location delegation never delivered a position on some phones (NoTwaFound, timeouts),
 * so the app now gets the position itself, in the foreground, where Android allows it to:
 *  1. ask for the location permission (or open Tahazit's app settings when Android will not ask again),
 *  2. show Google's "turn on location" dialog when location (or Google location accuracy) is off,
 *  3. get a fresh position (LocFetcher).
 * The result is kept for a few seconds and the app is restarted from its launcher, which hands it to the
 * page in the address fragment (#loc=... or #locerr=...). A fragment is never sent to any server.
 */
public class LocationActivity extends Activity {
    private static final int REQ_PERM = 21;
    private static final int REQ_RESOLVE = 22;

    private static final String PREFS = "tahazit";
    private static final String K_RESULT = "locResult";
    private static final String K_AT = "locResultAt";

    private enum Step { NONE, APP_SETTINGS, LOC_SETTINGS, DONE }
    private Step step = Step.NONE;
    private final StringBuilder diag = new StringBuilder();
    private LocFetcher fetcher;

    // ===== result hand-over to the launcher =====

    /** Keeps the result (an address fragment) for the next launcher start. */
    static void saveResult(Context c, String fragment) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString(K_RESULT, fragment)
                .putLong(K_AT, System.currentTimeMillis())
                .apply();
    }

    /** The kept result if it is less than a minute old; it is removed either way. */
    static String takeResult(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        String r = p.getString(K_RESULT, null);
        long at = p.getLong(K_AT, 0);
        if (r != null) p.edit().remove(K_RESULT).remove(K_AT).apply();
        long age = System.currentTimeMillis() - at;
        return (r != null && age >= 0 && age <= 60000) ? r : null;
    }

    /** Only characters that need no escaping in an address fragment. */
    static String clean(String s) {
        return s == null ? "" : s.replaceAll("[^A-Za-z0-9.:_,\\-]", "_");
    }

    /** Position rounded to 2 decimals (about 1 km), as everywhere else in the app. */
    static String okFragment(Location l, String via, String diag) {
        return String.format(Locale.US, "loc=%.2f,%.2f&via=%s&d=%s",
                l.getLatitude(), l.getLongitude(), clean(via), clean(diag));
    }

    static String errFragment(String reason, String via, String diag) {
        return "locerr=" + clean(reason) + "&via=" + clean(via) + "&d=" + clean(diag);
    }

    // ===== flow =====

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // A small spinner over the page while the position is found
        FrameLayout root = new FrameLayout(this);
        ProgressBar spin = new ProgressBar(this);
        root.addView(spin, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        setContentView(root);
        checkPermission();
    }

    private void note(String s) {
        if (diag.length() > 0) diag.append(',');
        diag.append(s);
    }

    private void checkPermission() {
        if (LocFetcher.granted(this)) { checkSettings(); return; }
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        int asked = p.getInt("locationAsked", 0);
        if (asked < 2 || shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) {
            p.edit().putInt("locationAsked", asked + 1).apply();
            note("ask");
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_PERM);
            return;
        }
        // Android will not show its dialog any more: open Tahazit's own settings screen
        note("appset");
        step = Step.APP_SETTINGS;
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
        } catch (RuntimeException e) {
            fail("denied");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_PERM) return;
        if (LocFetcher.granted(this)) checkSettings();
        else fail("denied");
    }

    private void checkSettings() {
        if (!LocFetcher.gmsOk(this)) {
            if (LocFetcher.anyOn(this)) { fetch(); return; }
            // No Google Play services: Android's own location screen
            note("locset");
            step = Step.LOC_SETTINGS;
            try {
                startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
            } catch (RuntimeException e) {
                fail("off");
            }
            return;
        }
        // Google's dialog: turns on location (and Google location accuracy) with one tap
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 10000).build();
        LocationSettingsRequest sr = new LocationSettingsRequest.Builder()
                .addLocationRequest(req).setAlwaysShow(true).build();
        LocationServices.getSettingsClient(this).checkLocationSettings(sr)
                .addOnSuccessListener(this, r -> { note("set:ok"); fetch(); })
                .addOnFailureListener(this, e -> {
                    if (e instanceof ResolvableApiException) {
                        note("set:ask");
                        try {
                            ((ResolvableApiException) e).startResolutionForResult(this, REQ_RESOLVE);
                            return;
                        } catch (IntentSender.SendIntentException | RuntimeException x) {
                            note("set:askfail");
                        }
                    } else {
                        note("set:" + e.getClass().getSimpleName());
                    }
                    afterSettings();
                });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_RESOLVE) return;
        note(resultCode == RESULT_OK ? "set:on" : "set:no");
        // "Turn on" accepted: search at once. Android may still report the providers as off for a moment
        // (seen on an Android 14 emulator), so this does not check them; LocFetcher listens to both anyway.
        if (resultCode == RESULT_OK) fetch();
        else afterSettings();
    }

    /** After the dialog: try whenever any provider is on (GPS can work without Google accuracy). */
    private void afterSettings() {
        if (LocFetcher.anyOn(this)) fetch();
        else fail("off");
    }

    @Override
    protected void onRestart() {
        // Back from Tahazit's settings screen or Android's location screen
        super.onRestart();
        if (step == Step.APP_SETTINGS) {
            step = Step.NONE;
            if (LocFetcher.granted(this)) checkSettings(); else fail("denied");
        } else if (step == Step.LOC_SETTINGS) {
            step = Step.NONE;
            if (LocFetcher.anyOn(this)) fetch(); else fail("off");
        }
    }

    private void fetch() {
        if (step == Step.DONE || fetcher != null) return;
        fetcher = new LocFetcher(this, 15000, 30000, true, (loc, d) -> {
            note(d);
            if (loc != null) finishWith(okFragment(loc, "btn", diag.toString()));
            else fail("nofix");
        });
        fetcher.start();
    }

    private void fail(String reason) {
        finishWith(errFragment(reason, "btn", diag.toString()));
    }

    private void finishWith(String fragment) {
        if (step == Step.DONE) return;
        step = Step.DONE;
        saveResult(this, fragment);
        startActivity(new Intent(this, LauncherActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        finish();
        overridePendingTransition(0, 0);
    }

    // Back (or the system closing it): onDestroy cancels the search and the page stays as it was
    @Override
    protected void onDestroy() {
        if (fetcher != null) fetcher.cancel();
        super.onDestroy();
    }
}
