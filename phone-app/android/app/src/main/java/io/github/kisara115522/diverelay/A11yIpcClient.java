package io.github.kisara115522.diverelay;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Main-process Binder IPC client for {@link A11yControlProvider} in the dedicated
 * `:a11y` process. Safely absorbs DeadObject/Remote/Provider errors so neither
 * process can take the other down.
 */
final class A11yIpcClient {
    private static final String TAG = "OmniA11yIpc";
    private static final ExecutorService ASYNC_EXEC = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "omni-a11y-ipc");
        t.setDaemon(true);
        return t;
    });

    private A11yIpcClient() {
    }

    private static Uri authorityUri(Context context) {
        return Uri.parse("content://" + context.getPackageName() + ".a11y");
    }

    private static Bundle callSync(Context context, String method, Bundle extras) {
        if (context == null) return null;
        try {
            return context.getApplicationContext()
                    .getContentResolver()
                    .call(authorityUri(context), method, null, extras);
        } catch (Throwable t) {
            Log.w(TAG, "IPC call failed for " + method + ": " + t.getMessage());
            return null;
        }
    }

    private static void callAsync(Context context, final String method, final Bundle extras) {
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();
        try {
            ASYNC_EXEC.execute(() -> callSync(appCtx, method, extras));
        } catch (Throwable ignored) {
        }
    }

    static boolean isEnabled(Context context) {
        if (context == null) return false;
        // Fast short-circuit so we never wake `:a11y` when Accessibility is turned off in Settings.
        if (!BridgePrefs.accessibilityEnabled(context)) {
            return false;
        }
        Bundle res = callSync(context, A11yControlProvider.METHOD_IS_ENABLED, null);
        return res != null && res.getBoolean("enabled", false);
    }

    static boolean isRelayConnected(Context context) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) {
            return false;
        }
        Bundle res = callSync(context, A11yControlProvider.METHOD_IS_ENABLED, null);
        return res != null && res.getBoolean("relayConnected", false);
    }

    static JSONObject dispatch(
            Context context,
            String method,
            String path,
            String body,
            boolean wsConnected) throws JSONException {
        Bundle extras = new Bundle();
        extras.putString("method", method == null ? "GET" : method);
        extras.putString("path", path == null ? "/status" : path);
        extras.putString("body", body == null ? "" : body);
        extras.putBoolean("wsConnected", wsConnected);
        Bundle res = callSync(context, A11yControlProvider.METHOD_DISPATCH, extras);
        if (res != null) {
            String raw = res.getString("json");
            if (raw != null && !raw.isEmpty()) {
                return new JSONObject(raw);
            }
        }
        JSONObject fallback = new JSONObject();
        fallback.put("ok", false);
        fallback.put("status", 503);
        fallback.put("error", "accessibility service not reachable");
        return fallback;
    }

    static boolean returnToApp(Context context) {
        Bundle res = callSync(context, A11yControlProvider.METHOD_RETURN_TO_APP, null);
        return res != null && res.getBoolean("returned", false);
    }

    static void returnToAppDelayed(Context context, long delayMs) {
        Bundle extras = new Bundle();
        extras.putLong("delayMs", delayMs);
        callAsync(context, A11yControlProvider.METHOD_RETURN_TO_APP_DELAYED, extras);
    }

    static void cancelActiveGesture(Context context) {
        callAsync(context, A11yControlProvider.METHOD_CANCEL_GESTURE, null);
    }

    static void showVoiceOverlay(
            Context context,
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putString("target", target == null ? "phone" : target);
        extras.putString("caption", caption == null ? "" : caption);
        extras.putBoolean("connecting", connecting);
        extras.putBoolean("aiMuted", aiMuted);
        callAsync(context, A11yControlProvider.METHOD_SHOW_VOICE_OVERLAY, extras);
    }

    static void updateVoiceOverlayState(
            Context context,
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putString("target", target == null ? "phone" : target);
        extras.putString("caption", caption == null ? "" : caption);
        extras.putBoolean("connecting", connecting);
        extras.putBoolean("aiMuted", aiMuted);
        callAsync(context, A11yControlProvider.METHOD_UPDATE_VOICE_OVERLAY_STATE, extras);
    }

    static void updateVoiceOverlayLevels(
            Context context,
            float userLevel,
            float aiLevel,
            boolean aiMuted) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putFloat("userLevel", userLevel);
        extras.putFloat("aiLevel", aiLevel);
        extras.putBoolean("aiMuted", aiMuted);
        callAsync(context, A11yControlProvider.METHOD_UPDATE_VOICE_OVERLAY_LEVELS, extras);
    }

    static void updateExecutionOverlay(
            Context context,
            String device,
            String caption,
            boolean running,
            boolean activityResumed,
            String model) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putString("device", device == null ? "phone" : device);
        extras.putString("caption", caption == null ? "" : caption);
        extras.putBoolean("running", running);
        extras.putBoolean("activityResumed", activityResumed);
        extras.putString("model", model == null ? "" : model);
        callAsync(context, A11yControlProvider.METHOD_UPDATE_EXECUTION_OVERLAY, extras);
    }

    static void updateOverlayModel(Context context, String model) {
        if (context == null || model == null || model.trim().isEmpty()) return;
        if (!BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putString("model", model.trim());
        callAsync(context, A11yControlProvider.METHOD_UPDATE_OVERLAY_MODEL, extras);
    }

    static void hideVoiceOverlay(Context context) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        callAsync(context, A11yControlProvider.METHOD_HIDE_VOICE_OVERLAY, null);
    }

    static void setActivityResumed(Context context, boolean resumed) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putBoolean("resumed", resumed);
        callAsync(context, A11yControlProvider.METHOD_SET_ACTIVITY_RESUMED, extras);
    }

    static void syncRelayConfig(
            Context context,
            boolean autoConnectPc,
            String base,
            String token,
            List<String> altBases) {
        if (context == null || !BridgePrefs.accessibilityEnabled(context)) return;
        Bundle extras = new Bundle();
        extras.putBoolean("autoConnectPc", autoConnectPc);
        extras.putString("base", base == null ? "" : base);
        extras.putString("token", token == null ? "" : token);
        if (altBases != null && !altBases.isEmpty()) {
            extras.putStringArrayList("altBases", new ArrayList<>(altBases));
        }
        callAsync(context, A11yControlProvider.METHOD_SYNC_RELAY_CONFIG, extras);
    }
}
