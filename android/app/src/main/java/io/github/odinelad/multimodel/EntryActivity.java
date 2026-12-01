package io.github.odinelad.multimodel;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * The home screen icon opens this activity. It starts the app from its launcher every time
 * (clearing the previous screen), instead of letting Android bring back the old Chrome screen.
 *
 * Why: Chrome shows notifications as the app's own (name and icon of Tahazit) only after the app
 * was started through its launcher with a verified link. After an app update, tapping the icon
 * used to bring back the old screen without that start, so Chrome showed the notifications as a
 * website (Chrome icon, site address, "Unsubscribe"), and the launcher's permission request
 * did not run either. Lives in its own hidden task, so the icon always reaches it.
 */
public class EntryActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent i = new Intent(this, LauncherActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(i);
        finish();
        overridePendingTransition(0, 0);
    }
}
