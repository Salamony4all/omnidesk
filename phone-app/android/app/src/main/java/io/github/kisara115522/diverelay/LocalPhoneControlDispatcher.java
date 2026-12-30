package io.github.kisara115522.diverelay;

import android.app.KeyguardManager;
import android.content.Context;
import android.media.AudioManager;
import android.os.Build;
import android.os.PowerManager;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * In-process dispatcher for on-device phone control commands.
 *
 * Shared by both OmniActivity (WebView standalone bridge, zero HTTP socket or
 * ForegroundService required) and PhoneBridgeService (paired PC HTTP / WS relay),
 * so phone self-control always talks directly to AutoControlService without
 * fragile loopback TCP connections or background service crashes.
 */
final class LocalPhoneControlDispatcher {
    private LocalPhoneControlDispatcher() {
    }

    static JSONObject dispatch(
            Context context,
            String method,
            String path,
            String body,
            boolean wsConnected) throws JSONException {
        Context appCtx = context.getApplicationContext();
        JSONObject response = new JSONObject();
        try {
            if ("GET".equals(method) && "/status".equals(path)) {
                response.put("ok", true);
                response.put("bridge", PhoneBridgeService.isServiceRunning() ? "on" : "in_process");
                response.put("accessibility", AutoControlService.isEnabled());
                response.put("wsConnected", wsConnected);
                int[] realSize = AutoControlService.getRealDisplaySize(appCtx);
                response.put("width", realSize[0]);
                response.put("height", realSize[1]);
                PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
                response.put("screenOn", pm != null && pm.isInteractive());
                AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
                response.put("mediaPlaying", am != null && am.isMusicActive());
                KeyguardManager km = (KeyguardManager) appCtx.getSystemService(Context.KEYGUARD_SERVICE);
                response.put("locked", km != null && km.isKeyguardLocked());
                if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    response.put("batteryOptimizationIgnored", pm.isIgnoringBatteryOptimizations(appCtx.getPackageName()));
                }
                String activeApp = AutoControlService.activePackage();
                if (activeApp != null) response.put("activeApp", activeApp);
                AutoControlService svc = AutoControlService.get();
                if (svc != null) {
                    String launcherApp = svc.resolveHomeLauncherPackage();
                    if (launcherApp != null) response.put("launcherApp", launcherApp);
                }
                response.put("address", "http://" + BridgePrefs.localAddress(appCtx) + ":" + PhoneBridgeService.PORT);
                response.put("port", PhoneBridgeService.PORT);
                return response;
            }
            if ("GET".equals(method) && "/health".equals(path)) {
                response.put("ok", true);
                response.put("accessibility", AutoControlService.isEnabled());
                response.put("wsConnected", wsConnected);
                return response;
            }
            if ("POST".equals(method) && "/stop".equals(path)) {
                AutoControlService.cancelActiveGesture();
                response.put("ok", true);
                response.put("result", "stopped");
                return response;
            }
            if ("POST".equals(method) && "/return-to-app".equals(path)) {
                boolean returned = AutoControlService.returnToOmniApp(appCtx);
                response.put("ok", true);
                response.put("returned", returned);
                return response;
            }
            if ("POST".equals(method) && "/overlay-state".equals(path)) {
                JSONObject overlayParams = (body == null || body.isEmpty()) ? new JSONObject() : new JSONObject(body);
                String model = overlayParams.optString("model", "");
                String caption = overlayParams.optString("caption", "");
                boolean running = overlayParams.optBoolean("running", false);
                String target = overlayParams.optString("target", "phone");
                if (!model.isEmpty()) {
                    AutoControlService.updateOverlayModel(model);
                }
                if (!caption.isEmpty()) {
                    AutoControlService.updateExecutionOverlay(target, caption, running, AutoControlService.isRemoteActivityResumed(), model);
                }
                response.put("ok", true);
                return response;
            }

            AutoControlService service = AutoControlService.get();
            if ("GET".equals(method) && "/ui".equals(path)) {
                if (service == null) return unavailable(response);
                response.put("ok", true);
                response.put("tree", service.uiTree());
                response.put("nodes", service.uiNodes());
                String active = AutoControlService.activePackage();
                if (active != null) response.put("activeApp", active);
                String launcherApp = service.resolveHomeLauncherPackage();
                if (launcherApp != null) response.put("launcherApp", launcherApp);
                return response;
            }
            if ("GET".equals(method) && "/screenshot".equals(path)) {
                if (service == null) return unavailable(response);
                return service.captureScreenshotJson();
            }
            if ("GET".equals(method) && "/apps".equals(path)) {
                if (service == null) return unavailable(response);
                response.put("ok", true);
                response.put("apps", service.listInstalledApps());
                return response;
            }
            if ("GET".equals(method) && "/browsers".equals(path)) {
                if (service == null) return unavailable(response);
                response.put("ok", true);
                response.put("browsers", service.listInstalledBrowsers());
                return response;
            }
            if ("GET".equals(method) && "/clipboard".equals(path)) {
                if (service == null) return unavailable(response);
                response.put("ok", true);
                response.put("text", service.readClipboard());
                return response;
            }

            JSONObject params = (body == null || body.isEmpty()) ? new JSONObject() : new JSONObject(body);
            if ("POST".equals(method) && "/clipboard".equals(path)) {
                if (service == null) return unavailable(response);
                boolean ok = service.writeClipboard(params.optString("text", ""));
                response.put("ok", ok);
                return response;
            }
            if ("POST".equals(method) && "/wake".equals(path)) {
                if (service == null) return unavailable(response);
                String res = service.wakeScreen();
                boolean ok = "woke".equals(res) || "already_awake".equals(res);
                response.put("ok", ok);
                response.put("result", res);
                if (!ok) {
                    response.put("status", 500);
                    response.put("error", res);
                }
                return response;
            }
            if ("POST".equals(method) && "/tap".equals(path)) {
                if (service == null) return unavailable(response);
                if (!params.has("x") || !params.has("y")) {
                    response.put("ok", false);
                    response.put("status", 400);
                    response.put("error", "x and y are required");
                    return response;
                }
                float x = (float) params.optDouble("x", Double.NaN);
                float y = (float) params.optDouble("y", Double.NaN);
                if (Float.isNaN(x) || Float.isNaN(y)) {
                    response.put("ok", false);
                    response.put("status", 400);
                    response.put("error", "x and y must be finite numbers");
                    return response;
                }
                notifyExecOverlay("Tapping phone…", true);
                String result = service.tap(x, y);
                boolean ok = "touched".equals(result);
                notifyExecOverlay(ok ? "Tapped phone" : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) {
                    response.put("status", 422);
                    response.put("error", result);
                }
                return response;
            }
            if ("POST".equals(method) && "/long_press".equals(path)) {
                if (service == null) return unavailable(response);
                if (!params.has("x") || !params.has("y")) {
                    response.put("ok", false);
                    response.put("status", 400);
                    response.put("error", "x and y are required");
                    return response;
                }
                float x = (float) params.optDouble("x", 0);
                float y = (float) params.optDouble("y", 0);
                notifyExecOverlay("Long-pressing…", true);
                String result = service.longPress(x, y);
                boolean ok = "touched".equals(result);
                notifyExecOverlay(ok ? "Long-pressed" : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) {
                    response.put("status", 422);
                    response.put("error", result);
                }
                return response;
            }
            if ("POST".equals(method) && "/swipe".equals(path)) {
                if (service == null) return unavailable(response);
                if (!params.has("x") || !params.has("y")) {
                    response.put("ok", false);
                    response.put("status", 400);
                    response.put("error", "x and y are required");
                    return response;
                }
                float x1 = (float) params.optDouble("x", 0);
                float y1 = (float) params.optDouble("y", 0);
                float x2 = (float) params.optDouble("toX", params.optDouble("to_x", x1));
                float y2 = (float) params.optDouble("toY", params.optDouble("to_y", y1));
                int duration = params.optInt("durationMs", 280);
                notifyExecOverlay("Swiping phone…", true);
                String result = service.swipe(x1, y1, x2, y2, duration);
                boolean ok = "touched".equals(result);
                notifyExecOverlay(ok ? "Swiped phone" : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) {
                    response.put("status", 422);
                    response.put("error", result);
                }
                return response;
            }
            if ("POST".equals(method) && "/scroll".equals(path)) {
                if (service == null) return unavailable(response);
                String dir = params.optString("direction", "down");
                float x = (float) params.optDouble("x", 0);
                float y = (float) params.optDouble("y", 0);
                notifyExecOverlay("Scrolling " + dir + "…", true);
                String result = service.scroll(dir, x, y);
                boolean ok = "scrolled".equals(result) || "touched".equals(result);
                notifyExecOverlay(ok ? "Scrolled " + dir : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) {
                    response.put("status", 422);
                    response.put("error", result);
                }
                return response;
            }
            if ("POST".equals(method) && "/type".equals(path)) {
                if (service == null) return unavailable(response);
                String text = params.optString("text", "");
                boolean pressEnter = params.optBoolean("press_enter", false);
                boolean append = params.optBoolean("append", false);
                notifyExecOverlay("Typing on phone…", true);
                String result = service.type(text, pressEnter, append);
                boolean ok = "typed".equals(result);
                notifyExecOverlay(ok ? "Typed on phone" : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) {
                    response.put("status", 422);
                    response.put("error", result);
                }
                return response;
            }
            if ("POST".equals(method) && "/node_action".equals(path)) {
                if (service == null) return unavailable(response);
                String action = params.optString("action", "");
                String name = params.optString("name", "");
                String className = params.optString("class_name", "");
                int x = params.optInt("x", 0);
                int y = params.optInt("y", 0);
                String text = params.optString("text", "");
                notifyExecOverlay(name.isEmpty() ? action : (action + " " + name), true);
                String result = service.nodeAction(action, name, className, x, y, text);
                boolean ok = "clicked".equals(result) || "long_clicked".equals(result)
                        || "typed".equals(result) || "touched".equals(result);
                notifyExecOverlay(ok ? (name.isEmpty() ? result : name) : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && "/key".equals(path)) {
                if (service == null) return unavailable(response);
                String key = params.optString("key", "");
                notifyExecOverlay("Pressing " + key, true);
                String result = service.globalKey(key);
                boolean ok = "key_sent".equals(result);
                if (ok && isMediaPlaybackKey(key)) {
                    try { Thread.sleep(120L); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
                    AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
                    if (am != null) {
                        response.put("mediaPlaying", am.isMusicActive());
                    }
                }
                notifyExecOverlay(ok ? "Pressed " + key : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && "/launch".equals(path)) {
                if (service == null) return unavailable(response);
                String pkg = params.optString("package", "");
                notifyExecOverlay("Opening " + pkg + "…", true);
                String result = service.launch(pkg);
                boolean ok = "launched".equals(result) || "launched_unconfirmed".equals(result);
                notifyExecOverlay(ok ? "Opened " + pkg : result, false);
                response.put("ok", ok);
                response.put("result", result);
                response.put("confirmed", "launched".equals(result));
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && "/open_url".equals(path)) {
                if (service == null) return unavailable(response);
                String url = params.optString("url", "");
                String browser = params.optString("browser", params.optString("browser_package", "")).trim();
                notifyExecOverlay(browser.isEmpty() ? "Opening link…" : "Opening link in " + browser + "…", true);
                String result = service.openUrl(url, browser);
                boolean ok = result != null && result.startsWith("opened");
                notifyExecOverlay(ok ? (browser.isEmpty() ? "Opened link" : "Opened in " + browser) : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) response.put("error", result);
                return response;
            }
            response.put("ok", false);
            response.put("status", 404);
            response.put("error", "unknown endpoint");
            return response;
        } catch (JSONException e) {
            response.put("ok", false);
            response.put("status", 400);
            response.put("error", "invalid JSON");
            return response;
        } catch (Exception e) {
            response.put("ok", false);
            response.put("status", 500);
            response.put("error", String.valueOf(e.getMessage()));
            return response;
        }
    }

    private static boolean isMediaPlaybackKey(String key) {
        if (key == null) return false;
        String upper = key.trim().toUpperCase(java.util.Locale.US);
        return upper.startsWith("MEDIA_")
                || "PLAY_PAUSE".equals(upper)
                || "PLAY".equals(upper)
                || "PAUSE".equals(upper)
                || "NEXT".equals(upper)
                || "PREVIOUS".equals(upper)
                || "PREV".equals(upper)
                || "STOP_MEDIA".equals(upper);
    }

    private static void notifyExecOverlay(String caption, boolean isRunning) {
        AutoControlService.updateExecutionOverlay("phone", caption, isRunning, AutoControlService.isRemoteActivityResumed());
    }

    private static JSONObject unavailable(JSONObject response) throws JSONException {
        response.put("ok", false);
        response.put("status", 503);
        response.put("error", "accessibility service not enabled");
        return response;
    }
}
