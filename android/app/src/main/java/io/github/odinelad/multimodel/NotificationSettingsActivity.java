package io.github.odinelad.multimodel;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;

/**
 * Opened from the web page (tahazit://notifications) whenever notifications are needed but do not arrive.
 * Runs in the foreground, so Android allows it to:
 *  1. show the notification permission dialog itself (Android 13+), when Android can still show it, or
 *  2. open Tahazit's notification settings screen directly, when the dialog can no longer be shown.
 * Afterwards the app is restarted from its launcher, so the page sees the new state.
 * (Needed because tapping the app icon while the app is still in recents brings back the old screen
 * without running the launcher, so the launcher's own request never ran after an update.)
 */
public class NotificationSettingsActivity extends Activity {
    private static final int REQ = 11;
    private boolean opened = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState != null) opened = savedInstanceState.getBoolean("opened", false);
        if (opened) return;
        opened = true;
        if (enabled()) { restartApp(); return; }
        if (Build.VERSION.SDK_INT >= 33 && canAsk()) {
            SharedPreferences p = getSharedPreferences("tahazit", MODE_PRIVATE);
            p.edit().putInt("notifAsked", p.getInt("notifAsked", 0) + 1).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ);
            return;
        }
        openSettings();
    }

    private boolean enabled() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    /** Android shows the dialog if it was never asked, or if it was refused once (rationale = true). */
    private boolean canAsk() {
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return false;
        int asked = getSharedPreferences("tahazit", MODE_PRIVATE).getInt("notifAsked", 0);
        return asked == 0 || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ) return;
        // Granted, or refused (the page then shows the "turn on" button for the blocked state): restart either way.
        restartApp();
    }

    private void openSettings() {
        Intent i;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
        }
        try {
            startActivity(i);
        } catch (RuntimeException e) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName())));
            } catch (RuntimeException ignored) {
                restartApp();
            }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putBoolean("opened", opened);
    }

    @Override
    protected void onRestart() {
        // Back from the settings screen.
        super.onRestart();
        restartApp();
    }

    /** Start the app from its launcher (clearing the old screen) so the page gets the fresh state. */
    private void restartApp() {
        startActivity(new Intent(this, LauncherActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        finish();
    }
}
