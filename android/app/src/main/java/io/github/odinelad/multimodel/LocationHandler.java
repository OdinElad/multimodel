package io.github.odinelad.multimodel;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.RemoteException;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.browser.trusted.TrustedWebActivityCallbackRemote;

import com.google.androidbrowserhelper.locationdelegation.LocationDelegationExtraCommandHandler;
import com.google.androidbrowserhelper.trusted.ExtraCommandHandler;

/*
 * Wraps the location delegation library.
 * The library answers Chrome's "checkAndroidLocationPermission" by always starting its
 * PermissionRequestActivity from this background service, even when the permission is already granted.
 * Android 10+ blocks activity starts from the background, so Chrome never got an answer and the page
 * waited until its timeout ("couldn't get your location in time"), also for users who had allowed location.
 * Here: when the permission is already granted, Chrome gets the answer at once, with no activity.
 * Otherwise the library's own flow runs as before (the first request is made in the foreground by LauncherActivity).
 */
public class LocationHandler implements ExtraCommandHandler {
    // Same names the library and Chrome use (library 1.1.2)
    private static final String CHECK = "checkAndroidLocationPermission";
    private static final String RESULT = "locationPermissionResult";

    private final LocationDelegationExtraCommandHandler lib = new LocationDelegationExtraCommandHandler();

    static boolean granted(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @NonNull
    @Override
    public Bundle handleExtraCommand(Context context, String commandName, Bundle args,
                                     @Nullable TrustedWebActivityCallbackRemote callback) {
        if (CHECK.equals(commandName) && callback != null && granted(context)) {
            Bundle answer = new Bundle();
            answer.putBoolean(RESULT, true);
            // Answered right after this call returns, like the library's own (asynchronous) answer
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    callback.runExtraCallback(CHECK, answer);
                } catch (RemoteException e) {
                    // Chrome went away: nothing to answer
                }
            });
            Bundle result = new Bundle();
            result.putBoolean(EXTRA_COMMAND_SUCCESS, true);
            return result;
        }
        return lib.handleExtraCommand(context, commandName, args, callback);
    }
}
