package io.github.kisara115522.diverelay;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Lightweight post-boot / post-update receiver.
 *
 * IMPORTANT (Android 14–16 / targetSdk 36):
 * Never call startForegroundService() or initialize EncryptedSharedPreferences
 * synchronously inside BOOT_COMPLETED or MY_PACKAGE_REPLACED — doing so triggers
 * ForegroundServiceDidNotStartInTimeException and crashes AutoControlService's
 * shared process, causing Android Settings to mark it as "malfunctioning".
 *
 * Background PC-to-Phone WebSocket relay is maintained directly by the
 * system-bound AutoControlService via AccessibilityWsRelay with zero FGS.
 */
public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "OmniBootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (context == null) return;
            final Context appCtx = context.getApplicationContext();
            Thread cleaner = new Thread(() -> {
                try {
                    BridgePrefs.setRunning(appCtx, false);
                } catch (Throwable t) {
                    Log.w(TAG, "Boot cleanup skipped", t);
                }
            }, "omni-boot-cleanup");
            cleaner.setDaemon(true);
            cleaner.start();
        } catch (Throwable t) {
            Log.w(TAG, "BootReceiver safely absorbed error", t);
        }
    }
}
