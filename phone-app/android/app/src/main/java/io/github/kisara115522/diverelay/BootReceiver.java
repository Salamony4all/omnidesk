package io.github.kisara115522.diverelay;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/**
 * Restarts the persistent PhoneBridgeService after device reboot or app update
 * whenever the phone is already paired with a PC.
 */
public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "OmniBootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        String token = OmniPairing.token(context);
        if (token == null || token.trim().isEmpty()) {
            return;
        }
        Intent service = new Intent(context, PhoneBridgeService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(service);
            } else {
                context.startService(service);
            }
        } catch (Exception e) {
            Log.w(TAG, "Unable to auto-start PhoneBridgeService from background", e);
        }
    }
}
