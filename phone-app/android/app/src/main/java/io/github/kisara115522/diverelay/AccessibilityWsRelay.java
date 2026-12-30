package io.github.kisara115522.diverelay;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Zero-ForegroundService outbound OkHttp WebSocket relay hosted inside the
 * system-bound AutoControlService so PC-to-Phone control survives reboots and
 * APK upgrades on Android 14–16 (targetSdk 36) without ever calling
 * startForegroundService() from the background.
 */
final class AccessibilityWsRelay {
    private static final String TAG = "OmniA11yRelay";
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");

    private static final class RelayConfig {
        final boolean autoConnectPc;
        final String base;
        final String token;
        final List<String> altBases;

        RelayConfig(boolean autoConnectPc, String base, String token, List<String> altBases) {
            this.autoConnectPc = autoConnectPc;
            this.base = base == null ? "" : base;
            this.token = token == null ? "" : token;
            this.altBases = altBases == null ? java.util.Collections.emptyList() : altBases;
        }
    }

    private static volatile boolean connected;
    private static volatile RelayConfig syncedConfig;
    private final Context appContext;
    private ScheduledExecutorService scheduler;
    private ExecutorService dispatchExecutor;
    private OkHttpClient wsClient;
    private volatile WebSocket socket;
    private final AtomicBoolean connecting = new AtomicBoolean(false);
    private volatile boolean started;
    private volatile boolean phoneActionRanInTask;
    private int retryCount = 0;
    private ScheduledFuture<?> reconnectTask;
    private ScheduledFuture<?> heartbeatTask;

    AccessibilityWsRelay(Context context) {
        this.appContext = context.getApplicationContext();
    }

    static boolean isConnected() {
        return connected;
    }

    static void updateSyncedConfig(boolean autoConnectPc, String base, String token, List<String> altBases) {
        syncedConfig = new RelayConfig(autoConnectPc, base, token, altBases);
    }

    static void requestRemoteAbort(Context context, final boolean hardStop) {
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();
        Thread t = new Thread(() -> {
            try {
                RelayConfig cfg = syncedConfig;
                String primaryBase = (cfg != null && !cfg.base.isEmpty()) ? cfg.base : OmniPairing.base(appCtx);
                String desktopToken = (cfg != null && !cfg.token.isEmpty()) ? cfg.token : OmniPairing.token(appCtx);
                if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
                    return;
                }
                List<String> bases;
                if (cfg != null && !cfg.altBases.isEmpty()) {
                    java.util.LinkedHashSet<String> merged = new java.util.LinkedHashSet<>();
                    if (OmniPairing.isOnWifi(appCtx)) {
                        for (String alt : cfg.altBases) {
                            if (OmniPairing.isPrivateHostUrl(alt)) merged.add(alt);
                        }
                        merged.add(primaryBase);
                        for (String alt : cfg.altBases) merged.add(alt);
                    } else {
                        for (String alt : cfg.altBases) {
                            if (OmniPairing.isHttpsTunnelUrl(alt)) merged.add(alt);
                        }
                        merged.add(primaryBase);
                        for (String alt : cfg.altBases) merged.add(alt);
                    }
                    bases = new java.util.ArrayList<>(merged);
                } else {
                    bases = OmniPairing.orderedSavedBases(appCtx, primaryBase);
                }
                OkHttpClient client = new OkHttpClient.Builder()
                        .connectTimeout(3, TimeUnit.SECONDS)
                        .readTimeout(5, TimeUnit.SECONDS)
                        .build();
                JSONObject body = new JSONObject().put("hardStop", hardStop);
                for (String base : bases) {
                    try {
                        Request req = new Request.Builder()
                                .url(base.replaceAll("/+$", "") + "/api/remote/abort")
                                .header("Authorization", "Bearer " + desktopToken)
                                .post(RequestBody.create(body.toString(), JSON))
                                .build();
                        try (Response resp = client.newCall(req).execute()) {
                            if (resp.isSuccessful()) return;
                        }
                    } catch (Throwable inner) {
                        Log.w(TAG, "abort via " + base + " failed", inner);
                    }
                }
            } catch (Throwable err) {
                Log.w(TAG, "requestRemoteAbort failed", err);
            }
        }, "omni-a11y-abort");
        t.setDaemon(true);
        t.start();
    }

    void triggerReconnectIfNeeded() {
        if (!started || scheduler == null || scheduler.isShutdown()) return;
        if (!connected && !connecting.get()) {
            try {
                scheduler.execute(this::connectOnce);
            } catch (Throwable ignored) {
            }
        }
    }

    synchronized void startDelayed(long delayMs) {
        if (started) return;
        started = true;
        try {
            scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "omni-a11y-relay");
                t.setDaemon(true);
                return t;
            });
            dispatchExecutor = Executors.newFixedThreadPool(3, r -> {
                Thread t = new Thread(r, "omni-a11y-dispatch");
                t.setDaemon(true);
                return t;
            });
            wsClient = new OkHttpClient.Builder()
                    .connectTimeout(5, TimeUnit.SECONDS)
                    .readTimeout(0, TimeUnit.MILLISECONDS)
                    .pingInterval(20, TimeUnit.SECONDS)
                    .build();
            heartbeatTask = scheduler.scheduleAtFixedRate(() -> {
                try {
                    if (!started) return;
                    RelayConfig cfg = syncedConfig;
                    boolean autoConnect = cfg != null ? cfg.autoConnectPc : OmniPairing.shouldAutoConnectPc(appContext);
                    if (!autoConnect) return;
                    if (!connected && !connecting.get()) {
                        connectOnce();
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "Relay heartbeat skipped", t);
                }
            }, Math.max(500L, delayMs), 45_000L, TimeUnit.MILLISECONDS);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to start AccessibilityWsRelay", t);
            started = false;
        }
    }

    synchronized void stop() {
        started = false;
        connected = false;
        connecting.set(false);
        try {
            if (reconnectTask != null) reconnectTask.cancel(true);
            reconnectTask = null;
        } catch (Throwable ignored) {
        }
        try {
            if (heartbeatTask != null) heartbeatTask.cancel(true);
            heartbeatTask = null;
        } catch (Throwable ignored) {
        }
        try {
            WebSocket s = socket;
            socket = null;
            if (s != null) s.close(1000, "Accessibility unbound");
        } catch (Throwable ignored) {
        }
        try {
            if (scheduler != null) scheduler.shutdownNow();
            scheduler = null;
        } catch (Throwable ignored) {
        }
        try {
            if (dispatchExecutor != null) dispatchExecutor.shutdownNow();
            dispatchExecutor = null;
        } catch (Throwable ignored) {
        }
    }

    private void connectOnce() {
        if (!started || wsClient == null) return;
        if (!connecting.compareAndSet(false, true)) return;
        try {
            RelayConfig cfg = syncedConfig;
            boolean autoConnect = cfg != null ? cfg.autoConnectPc : OmniPairing.shouldAutoConnectPc(appContext);
            if (!autoConnect) {
                connecting.set(false);
                return;
            }
            String primaryBase = (cfg != null && !cfg.base.isEmpty()) ? cfg.base : OmniPairing.base(appContext);
            String desktopToken = (cfg != null && !cfg.token.isEmpty()) ? cfg.token : OmniPairing.token(appContext);
            if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
                connecting.set(false);
                return;
            }
            List<String> bases;
            if (cfg != null && !cfg.altBases.isEmpty()) {
                java.util.LinkedHashSet<String> merged = new java.util.LinkedHashSet<>();
                if (OmniPairing.isOnWifi(appContext)) {
                    for (String alt : cfg.altBases) {
                        if (OmniPairing.isPrivateHostUrl(alt)) merged.add(alt);
                    }
                    merged.add(primaryBase);
                    for (String alt : cfg.altBases) merged.add(alt);
                } else {
                    for (String alt : cfg.altBases) {
                        if (OmniPairing.isHttpsTunnelUrl(alt)) merged.add(alt);
                    }
                    merged.add(primaryBase);
                    for (String alt : cfg.altBases) merged.add(alt);
                }
                bases = new java.util.ArrayList<>(merged);
            } else {
                bases = OmniPairing.orderedSavedBases(appContext, primaryBase);
            }
            for (String base : bases) {
                if (!started) break;
                try {
                    String cleanBase = base.replaceAll("/+$", "");
                    String localIp = BridgePrefs.localAddressForPeer(appContext, cleanBase);
                    JSONObject regBody = new JSONObject()
                            .put("url", "http://" + localIp + ":" + PhoneBridgeService.PORT)
                            .put("token", BridgePrefs.token(appContext))
                            .put("port", PhoneBridgeService.PORT);
                    Request regReq = new Request.Builder()
                            .url(cleanBase + "/api/remote/phone-bridge/register")
                            .header("Authorization", "Bearer " + desktopToken)
                            .post(RequestBody.create(regBody.toString(), JSON))
                            .build();
                    try (Response r = wsClient.newCall(regReq).execute()) {
                        // Best-effort registration; WS ticket proceeds regardless.
                    } catch (Throwable ignored) {
                    }

                    Request ticketReq = new Request.Builder()
                            .url(cleanBase + "/api/remote/sse-ticket")
                            .header("Authorization", "Bearer " + desktopToken)
                            .post(RequestBody.create("{}", JSON))
                            .build();
                    String ticket = null;
                    try (Response resp = wsClient.newCall(ticketReq).execute()) {
                        if (resp.isSuccessful() && resp.body() != null) {
                            JSONObject json = new JSONObject(resp.body().string());
                            ticket = json.optString("ticket", "");
                        }
                    }
                    if (ticket == null || ticket.isEmpty()) continue;

                    String wsUrl = cleanBase
                            .replaceFirst("^https://", "wss://")
                            .replaceFirst("^http://", "ws://")
                            + "/api/remote/ws?ticket=" + java.net.URLEncoder.encode(ticket, "UTF-8")
                            + "&paused=1&role=phone_bridge";
                    WebSocket old = socket;
                    if (old != null) {
                        try { old.cancel(); } catch (Throwable ignored) { }
                    }
                    socket = wsClient.newWebSocket(new Request.Builder().url(wsUrl).build(), new Listener());
                    return;
                } catch (Throwable inner) {
                    Log.w(TAG, "Relay connect attempt failed via " + base, inner);
                }
            }
            connecting.set(false);
            scheduleReconnect();
        } catch (Throwable t) {
            connecting.set(false);
            scheduleReconnect();
        }
    }

    private void scheduleReconnect() {
        try {
            if (!started || scheduler == null || scheduler.isShutdown()) return;
            if (reconnectTask != null) reconnectTask.cancel(false);
            int retry = Math.min(retryCount++, 4);
            long delaySec = Math.min(15L, 2L << retry);
            reconnectTask = scheduler.schedule(this::connectOnce, delaySec, TimeUnit.SECONDS);
        } catch (Throwable ignored) {
        }
    }

    private final class Listener extends WebSocketListener {
        @Override
        public void onOpen(WebSocket webSocket, Response response) {
            connected = true;
            connecting.set(false);
            retryCount = 0;
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            try {
                JSONObject msg = new JSONObject(text);
                String type = msg.optString("type", "");
                if ("phone_bridge_request".equals(type)) {
                    final String id = msg.optString("id", "");
                    final String path = msg.optString("path", "/status");
                    final String method = msg.optString("method", "GET");
                    final String body = msg.optString("body", "");
                    if ("POST".equals(method) && !"/stop".equals(path) && !"/return-to-app".equals(path)) {
                        phoneActionRanInTask = true;
                    }
                    ExecutorService exec = dispatchExecutor;
                    if (exec == null || exec.isShutdown()) return;
                    exec.execute(() -> {
                        try {
                            JSONObject resp = LocalPhoneControlDispatcher.dispatch(
                                    appContext, method, path, body, true);
                            int status = resp.optInt("status", 200);
                            JSONObject reply = new JSONObject()
                                    .put("type", "phone_bridge_response")
                                    .put("id", id)
                                    .put("status", status)
                                    .put("body", resp.toString());
                            webSocket.send(reply.toString());
                        } catch (Throwable e) {
                            try {
                                JSONObject err = new JSONObject()
                                        .put("type", "phone_bridge_response")
                                        .put("id", id)
                                        .put("status", 500)
                                        .put("body", new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage())).toString());
                                webSocket.send(err.toString());
                            } catch (Throwable ignored) {
                            }
                        }
                    });
                } else if ("event".equals(type)) {
                    String ev = msg.optString("event", "");
                    JSONObject data = msg.optJSONObject("data");
                    if ("action_event".equals(ev) && data != null) {
                        String device = "phone".equalsIgnoreCase(data.optString("device", "pc")) ? "phone" : "pc";
                        String label = data.optString("label", data.optString("toolName", "Working…"));
                        String status = data.optString("status", "");
                        String model = data.optString("model", "");
                        boolean isRunning = "running".equals(status);
                        if ("phone".equals(device)) phoneActionRanInTask = true;
                        AutoControlService.updateExecutionOverlay(device, label, isRunning, AutoControlService.isRemoteActivityResumed(), model);
                    } else if ("task_lifecycle".equals(ev) && data != null) {
                        String phase = data.optString("phase", "");
                        String model = data.optString("model", "");
                        String summary = data.optString("summary", "");
                        if ("completed".equals(phase) || "failed".equals(phase)) {
                            boolean shouldReturn = phoneActionRanInTask || data.optBoolean("phoneTouched", false);
                            phoneActionRanInTask = false;
                            AutoControlService.updateExecutionOverlay(
                                    "phone",
                                    summary.isEmpty() ? ("completed".equals(phase) ? "Task finished" : "Task failed") : summary,
                                    false,
                                    AutoControlService.isRemoteActivityResumed(),
                                    model);
                            if (shouldReturn && !AutoControlService.isRemoteActivityResumed()) {
                                AutoControlService.returnToOmniAppDelayed(appContext, 550L);
                            }
                        }
                    } else if ("arbiter".equals(ev) && data != null && data.optBoolean("hardStopped", false)) {
                        phoneActionRanInTask = false;
                        AutoControlService.cancelActiveGesture();
                        AutoControlService.hideVoiceOverlay();
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "Relay message parse error", t);
            }
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            connected = false;
            connecting.set(false);
            if (code != 4001 && started) scheduleReconnect();
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            connected = false;
            connecting.set(false);
            if (started) scheduleReconnect();
        }
    }
}
