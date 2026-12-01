/*
 * Copyright 2020 Google Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.github.odinelad.multimodel;

import android.Manifest;
import android.app.NotificationManager;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import androidx.browser.customtabs.CustomTabsClient;

import com.google.androidbrowserhelper.trusted.TwaLauncher;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;



public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    

    

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Setting an orientation crashes the app due to the transparent background on Android 8.0
        // Oreo and below. We only set the orientation on Oreo and above. This only affects the
        // splash screen and Chrome will still respect the orientation.
        // See https://github.com/GoogleChromeLabs/bubblewrap/issues/496 for details.
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.O) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT);
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    /**
     * Browsers that fully support Trusted Web Activities with notification delegation, so that
     * notifications are shown as coming from this app (not from the website) and the permission
     * prompt is the regular Android one. Some default browsers (for example Samsung Internet on
     * Samsung phones) run TWAs without notification delegation, which shows a website permission
     * prompt and delivers notifications through the browser instead of the app.
     */
    private static final List<String> PREFERRED_BROWSERS = Arrays.asList(
            "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary");

    @Override
    protected TwaLauncher createTwaLauncher() {
        // Prefer an installed Chrome channel over the default browser. If none is installed
        // (or it is disabled), fall back to the library's normal choice (the default browser).
        String provider = null;
        try {
            provider = CustomTabsClient.getPackageName(this, PREFERRED_BROWSERS, true);
        } catch (RuntimeException e) {
            provider = null;
        }
        if (provider == null) return super.createTwaLauncher();
        return new TwaLauncher(this, provider, getTaskId());
    }

    @Override
    protected Uri getLaunchingUrl() {
        // Get the original launch Url.
        Uri uri = super.getLaunchingUrl();
        // Tell the web app which Android app version opened it, so Settings > About can show it.
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            uri = uri.buildUpon().appendQueryParameter("apk", pi.versionName + " (" + code + ")").build();
            // Tell the page whether notifications are blocked in a way only the settings screen can fix
            // (off, and Android will not show its dialog any more). Only then does the page offer that button.
            uri = uri.buildUpon().appendQueryParameter("np", notificationsBlocked() ? "blocked" : "ok").build();
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            // Without the version the app still opens normally.
        }
        return uri;
    }

    /*
     * Location permission is asked here, by our own activity in the foreground, before Chrome opens.
     * The location delegation library asks from a background service when the page requests the
     * position, and Android 10+ blocks activity starts from the background on many phones, so that
     * prompt never appeared and the page waited until its timeout.
     * Asked at most twice (Android itself stops showing the dialog after the second "Don't allow").
     */
    private static final int REQ_LOCATION = 7;

    private boolean hasLocationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return true; // before Android 13 notifications need no runtime permission
        return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean notificationsBlocked() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null || nm.areNotificationsEnabled()) return false; // minSdk 24, so always available
        if (Build.VERSION.SDK_INT < 33) return true; // no dialog exists before Android 13: only settings can turn them on
        int asked = getSharedPreferences("tahazit", MODE_PRIVATE).getInt("notifAsked", 0);
        if (asked == 0) return false; // never asked yet: the dialog will be shown, not blocked
        // After asking: blocked when we stop asking (2 times) or Android itself will not show the dialog again
        return asked >= 2 || !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS);
    }

    /*
     * Notifications (Android 13+) are asked here too, in the foreground, for the same reason as location:
     * the delegation library asks from a background service, which Android blocks, so the web page saw the
     * permission as granted while Android dropped every notification (seen after reinstalling from Google Play).
     * Each permission is asked at most twice; both are shown one after the other in a single request.
     */
    @Override
    protected boolean shouldLaunchImmediately() {
        SharedPreferences prefs = getSharedPreferences("tahazit", MODE_PRIVATE);
        List<String> ask = new ArrayList<>();
        SharedPreferences.Editor ed = prefs.edit();
        int locAsked = prefs.getInt("locationAsked", 0);
        if (!hasLocationPermission() && locAsked < 2) {
            ask.add(Manifest.permission.ACCESS_FINE_LOCATION);
            ask.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            ed.putInt("locationAsked", locAsked + 1);
        }
        int notifAsked = prefs.getInt("notifAsked", 0);
        if (!hasNotificationPermission() && notifAsked < 2) {
            ask.add(Manifest.permission.POST_NOTIFICATIONS);
            ed.putInt("notifAsked", notifAsked + 1);
        }
        if (ask.isEmpty()) return true;
        ed.apply();
        requestPermissions(ask.toArray(new String[0]), REQ_LOCATION);
        return false;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION) launchTwa();
    }
}
