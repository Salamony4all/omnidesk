package io.github.kisara115522.diverelay;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

import org.json.JSONObject;

import java.util.ArrayList;

/**
 * Internal non-exported ContentProvider hosted in the dedicated `:a11y` process
 * alongside {@link AutoControlService}. Lets the main UI/WebView process and
 * {@link PhoneBridgeService} talk to Accessibility cleanly over Binder IPC so
 * terminating or crashing the main app process never kills or destabilizes
 * AutoControlService (preventing Android's "malfunctioning" flag).
 */
public final class A11yControlProvider extends ContentProvider {
    private static final String TAG = "OmniA11yProvider";

    static final String ACTION_A11Y_STATE_CHANGED =
            "io.github.kisara115522.diverelay.ACTION_A11Y_STATE_CHANGED";
    static final String ACTION_OVERLAY_TOGGLE_AI_MUTE =
            "io.github.kisara115522.diverelay.ACTION_OVERLAY_TOGGLE_AI_MUTE";
    static final String ACTION_OVERLAY_STOP =
            "io.github.kisara115522.diverelay.ACTION_OVERLAY_STOP";

    static final String EXTRA_CONNECTED = "connected";
    static final String EXTRA_HARD_STOP = "hardStop";

    static final String METHOD_IS_ENABLED = "isEnabled";
    static final String METHOD_DISPATCH = "dispatch";
    static final String METHOD_CANCEL_GESTURE = "cancelActiveGesture";
    static final String METHOD_SHOW_VOICE_OVERLAY = "showVoiceOverlay";
    static final String METHOD_UPDATE_VOICE_OVERLAY_STATE = "updateVoiceOverlayState";
    static final String METHOD_UPDATE_VOICE_OVERLAY_LEVELS = "updateVoiceOverlayLevels";
    static final String METHOD_UPDATE_EXECUTION_OVERLAY = "updateExecutionOverlay";
    static final String METHOD_UPDATE_OVERLAY_MODEL = "updateOverlayModel";
    static final String METHOD_HIDE_VOICE_OVERLAY = "hideVoiceOverlay";
    static final String METHOD_RETURN_TO_APP = "returnToApp";
    static final String METHOD_RETURN_TO_APP_DELAYED = "returnToAppDelayed";
    static final String METHOD_SET_ACTIVITY_RESUMED = "setActivityResumed";
    static final String METHOD_SYNC_RELAY_CONFIG = "syncRelayConfig";

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        Bundle out = new Bundle();
        if (method == null || getContext() == null) {
            return out;
        }
        try {
            switch (method) {
                case METHOD_IS_ENABLED:
                    out.putBoolean("enabled", AutoControlService.isEnabled());
                    out.putBoolean("relayConnected", AccessibilityWsRelay.isConnected());
                    return out;

                case METHOD_DISPATCH: {
                    String httpMethod = extras != null ? extras.getString("method", "GET") : "GET";
                    String path = extras != null ? extras.getString("path", "/status") : "/status";
                    String body = extras != null ? extras.getString("body", "") : "";
                    boolean wsConnected = extras != null && extras.getBoolean("wsConnected", false);
                    JSONObject resp = LocalPhoneControlDispatcher.dispatch(
                            getContext().getApplicationContext(),
                            httpMethod,
                            path,
                            body,
                            wsConnected || AccessibilityWsRelay.isConnected());
                    out.putString("json", resp.toString());
                    return out;
                }

                case METHOD_CANCEL_GESTURE:
                    AutoControlService.cancelActiveGesture();
                    return out;

                case METHOD_SHOW_VOICE_OVERLAY: {
                    String target = extras != null ? extras.getString("target", "phone") : "phone";
                    String caption = extras != null ? extras.getString("caption", "") : "";
                    boolean connecting = extras != null && extras.getBoolean("connecting", false);
                    boolean aiMuted = extras != null && extras.getBoolean("aiMuted", false);
                    boolean shown = AutoControlService.showVoiceOverlayWithDefaultCallbacks(
                            target, caption, connecting, aiMuted);
                    out.putBoolean("shown", shown);
                    return out;
                }

                case METHOD_UPDATE_VOICE_OVERLAY_STATE: {
                    String target = extras != null ? extras.getString("target", "phone") : "phone";
                    String caption = extras != null ? extras.getString("caption", "") : "";
                    boolean connecting = extras != null && extras.getBoolean("connecting", false);
                    boolean aiMuted = extras != null && extras.getBoolean("aiMuted", false);
                    AutoControlService.updateVoiceOverlayState(target, caption, connecting, aiMuted);
                    return out;
                }

                case METHOD_UPDATE_VOICE_OVERLAY_LEVELS: {
                    float userLevel = extras != null ? extras.getFloat("userLevel", 0f) : 0f;
                    float aiLevel = extras != null ? extras.getFloat("aiLevel", 0f) : 0f;
                    boolean aiMuted = extras != null && extras.getBoolean("aiMuted", false);
                    AutoControlService.updateVoiceOverlayLevels(userLevel, aiLevel, aiMuted);
                    return out;
                }

                case METHOD_UPDATE_EXECUTION_OVERLAY: {
                    String device = extras != null ? extras.getString("device", "phone") : "phone";
                    String caption = extras != null ? extras.getString("caption", "") : "";
                    boolean running = extras != null && extras.getBoolean("running", false);
                    boolean activityResumed = extras != null && extras.getBoolean("activityResumed", false);
                    String model = extras != null ? extras.getString("model", "") : "";
                    AutoControlService.updateExecutionOverlay(device, caption, running, activityResumed, model);
                    return out;
                }

                case METHOD_UPDATE_OVERLAY_MODEL: {
                    String model = extras != null ? extras.getString("model", "") : "";
                    AutoControlService.updateOverlayModel(model);
                    return out;
                }

                case METHOD_HIDE_VOICE_OVERLAY:
                    AutoControlService.hideVoiceOverlay();
                    return out;

                case METHOD_RETURN_TO_APP: {
                    boolean returned = AutoControlService.returnToOmniApp(getContext().getApplicationContext());
                    out.putBoolean("returned", returned);
                    return out;
                }

                case METHOD_RETURN_TO_APP_DELAYED: {
                    long delayMs = extras != null ? extras.getLong("delayMs", 550L) : 550L;
                    AutoControlService.returnToOmniAppDelayed(getContext().getApplicationContext(), delayMs);
                    return out;
                }

                case METHOD_SET_ACTIVITY_RESUMED: {
                    boolean resumed = extras != null && extras.getBoolean("resumed", false);
                    AutoControlService.setRemoteActivityResumed(resumed);
                    return out;
                }

                case METHOD_SYNC_RELAY_CONFIG: {
                    boolean autoConnectPc = extras != null && extras.getBoolean("autoConnectPc", false);
                    String base = extras != null ? extras.getString("base", "") : "";
                    String token = extras != null ? extras.getString("token", "") : "";
                    ArrayList<String> altBases = extras != null ? extras.getStringArrayList("altBases") : null;
                    AutoControlService.syncRelayConfig(autoConnectPc, base, token, altBases);
                    return out;
                }

                default:
                    return out;
            }
        } catch (Throwable t) {
            Log.w(TAG, "Provider call failed for " + method, t);
            try {
                out.putString("json", new JSONObject()
                        .put("ok", false)
                        .put("status", 500)
                        .put("error", String.valueOf(t.getMessage()))
                        .toString());
            } catch (Throwable ignored) {
            }
            return out;
        }
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        return null;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
