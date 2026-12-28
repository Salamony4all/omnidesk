package io.github.kisara115522.diverelay;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.DisplayMetrics;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Persistent background bridge service for Android Phone Control.
 *
 * - Runs both the local HTTP bridge (:8766) AND a native OkHttp WebSocket relay
 *   connection to the paired PC so phone control stays active even when OmniActivity
 *   is minimized, swiped away, or the phone switches between Wi-Fi and 4G/5G.
 * - Uses SPECIAL_USE foreground service type on Android 14+ (no 6h dataSync limit).
 * - Holds PARTIAL_WAKE_LOCK + WifiLock while active so Doze doesn't stall commands.
 * - Re-registers LAN IP and reconnects WS automatically via ConnectivityManager.NetworkCallback.
 */
public class PhoneBridgeService extends Service {
    private static final String TAG = "PhoneBridge";
    public static final int PORT = 8766;
    private static final String CHANNEL = "phone_bridge";
    private static final int NOTICE_ID = 4101;
    private static final int MAX_BODY_BYTES = 2 * 1024 * 1024;
    public static final String EXTRA_LIVE_VOICE_ACTIVE = "io.github.kisara115522.diverelay.LIVE_VOICE_ACTIVE";
    public static final String EXTRA_VOICE_CAPTION = "io.github.kisara115522.diverelay.VOICE_CAPTION";
    public static final String ACTION_STOP_LIVE_VOICE = "io.github.kisara115522.diverelay.STOP_LIVE_VOICE";

    private static volatile boolean relayWsConnected;

    public static boolean isRelayWsConnected() {
        return relayWsConnected;
    }

    public static void requestRemoteAbortStatic(Context context, boolean hardStop) {
        final Context appCtx = context.getApplicationContext();
        Thread t = new Thread(() -> {
            try {
                String primaryBase = OmniPairing.base(appCtx);
                String desktopToken = OmniPairing.token(appCtx);
                if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
                    return;
                }
                OkHttpClient client = new OkHttpClient.Builder()
                        .connectTimeout(3, TimeUnit.SECONDS)
                        .readTimeout(5, TimeUnit.SECONDS)
                        .build();
                JSONObject body = new JSONObject().put("hardStop", hardStop);
                for (String base : OmniPairing.orderedSavedBases(appCtx, primaryBase)) {
                    try {
                        Request req = new Request.Builder()
                                .url(base.replaceAll("/+$", "") + "/api/remote/abort")
                                .header("Authorization", "Bearer " + desktopToken)
                                .post(RequestBody.create(body.toString(), MediaType.get("application/json; charset=utf-8")))
                                .build();
                        try (Response resp = client.newCall(req).execute()) {
                            if (resp.isSuccessful()) return;
                        }
                    } catch (Exception inner) {
                        Log.w(TAG, "abort via " + base + " failed", inner);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "requestRemoteAbort failed", e);
            }
        }, "phone-bridge-abort");
        t.setDaemon(true);
        t.start();
    }

    private ServerSocket server;
    private ExecutorService clients;
    private ScheduledExecutorService scheduler;
    private OkHttpClient wsClient;
    private volatile WebSocket relaySocket;
    private final AtomicBoolean wsConnecting = new AtomicBoolean(false);
    private int wsRetryCount = 0;
    private ScheduledFuture<?> wsReconnectTask;
    private ScheduledFuture<?> heartbeatTask;
    private ConnectivityManager.NetworkCallback networkCallback;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    private volatile boolean running;
    private volatile boolean liveVoiceActive;
    private volatile String liveVoiceCaption = "";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean isVoiceStateUpdateOnly = false;
        if (intent != null) {
            if (ACTION_STOP_LIVE_VOICE.equals(intent.getAction())) {
                liveVoiceActive = false;
                liveVoiceCaption = "";
                AutoControlService.cancelActiveGesture();
                OmniActivity.requestStopFromOverlay(false);
                requestRemoteAbortStatic(this, false);
                startForegroundSafe();
                return START_STICKY;
            }
            if (intent.hasExtra(EXTRA_LIVE_VOICE_ACTIVE)) {
                liveVoiceActive = intent.getBooleanExtra(EXTRA_LIVE_VOICE_ACTIVE, false);
                String cap = intent.getStringExtra(EXTRA_VOICE_CAPTION);
                liveVoiceCaption = cap == null ? "" : cap;
                isVoiceStateUpdateOnly = running;
            }
        }
        startForegroundSafe();
        if (!running) {
            running = true;
            BridgePrefs.setRunning(this, true);
            clients = Executors.newCachedThreadPool();
            scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "phone-bridge-sched");
                t.setDaemon(true);
                return t;
            });
            wsClient = new OkHttpClient.Builder()
                    .connectTimeout(5, TimeUnit.SECONDS)
                    .readTimeout(0, TimeUnit.MILLISECONDS)
                    .pingInterval(20, TimeUnit.SECONDS)
                    .build();
            acquireLocks();
            bindServerWithRetry();
            registerNetworkCallback();
            scheduleHeartbeat();
            triggerRegisterAndWs();
        } else if (!isVoiceStateUpdateOnly) {
            triggerRegisterAndWs();
        }
        return START_STICKY;
    }

    private void bindServerWithRetry() {
        Thread accept = new Thread(() -> {
            IOException lastErr = null;
            for (int attempt = 0; attempt < 3 && running; attempt++) {
                try {
                    ServerSocket s = new ServerSocket();
                    s.setReuseAddress(true);
                    s.bind(new InetSocketAddress(PORT));
                    server = s;
                    Log.i(TAG, "listening on " + BridgePrefs.localAddress(PhoneBridgeService.this) + ":" + PORT);
                    acceptLoop();
                    return;
                } catch (IOException e) {
                    lastErr = e;
                    Log.w(TAG, "server bind attempt " + (attempt + 1) + " failed", e);
                    try {
                        Thread.sleep(500L);
                    } catch (InterruptedException ignored) {
                        return;
                    }
                }
            }
            if (running) {
                // Keep service running even if :8766 port was busy so native WS relay still works!
                Log.w(TAG, "local HTTP server unavailable; continuing with native WS relay", lastErr);
            }
        }, "phone-bridge-accept");
        accept.setDaemon(true);
        accept.start();
    }

    private void acquireLocks() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "OmniDesk:PhoneBridge");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        } catch (Exception e) {
            Log.w(TAG, "PARTIAL_WAKE_LOCK acquire failed", e);
        }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm != null && wifiLock == null) {
                int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "OmniDesk:PhoneBridgeWifi");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
        } catch (Exception e) {
            Log.w(TAG, "WifiLock acquire failed", e);
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        wakeLock = null;
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) {
        }
        wifiLock = null;
    }

    private void registerNetworkCallback() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    if (running) triggerRegisterAndWs();
                }

                @Override
                public void onLinkPropertiesChanged(Network network, LinkProperties linkProperties) {
                    if (running) triggerRegisterAndWs();
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception e) {
            Log.w(TAG, "NetworkCallback registration failed", e);
        }
    }

    private void scheduleHeartbeat() {
        if (scheduler == null) return;
        if (heartbeatTask != null) heartbeatTask.cancel(false);
        heartbeatTask = scheduler.scheduleAtFixedRate(() -> {
            if (!running) return;
            registerWithDesktopOnce();
            if (!relayWsConnected && !wsConnecting.get()) {
                connectRelayWebSocket();
            }
        }, 45, 45, TimeUnit.SECONDS);
    }

    private void triggerRegisterAndWs() {
        if (clients == null || !running) return;
        clients.execute(() -> {
            registerWithDesktopOnce();
            if (!relayWsConnected && !wsConnecting.get()) {
                connectRelayWebSocket();
            }
        });
    }

    @Override
    public void onTimeout(int startId) {
        Log.w(TAG, "foreground service timeout; re-promoting");
        startForegroundSafe();
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        Log.w(TAG, "foreground service timeout for type " + fgsType + "; re-promoting");
        startForegroundSafe();
    }

    private void startForegroundSafe() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Phone bridge", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(channel);
        }

        Notification notification;
        if (liveVoiceActive) {
            Intent openApp = new Intent(this, OmniActivity.class);
            openApp.setAction(Intent.ACTION_MAIN);
            openApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            PendingIntent openIntent = PendingIntent.getActivity(
                    this,
                    4103,
                    openApp,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            Intent stopVoice = new Intent(this, PhoneBridgeService.class);
            stopVoice.setAction(ACTION_STOP_LIVE_VOICE);
            PendingIntent stopIntent = PendingIntent.getService(
                    this,
                    4104,
                    stopVoice,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            String text = (liveVoiceCaption != null && !liveVoiceCaption.isEmpty())
                    ? liveVoiceCaption
                    : "Listening in background · Tap to open OmniDesk";
            notification = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("OmniDesk live voice active")
                    .setContentText(text)
                    .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                    .setOngoing(true)
                    .setContentIntent(openIntent)
                    .addAction(new Notification.Action.Builder(
                            Icon.createWithResource(this, android.R.drawable.ic_menu_view),
                            "Open",
                            openIntent).build())
                    .addAction(new Notification.Action.Builder(
                            Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel),
                            "Stop",
                            stopIntent).build())
                    .build();
        } else {
            Intent speak = new Intent(this, OmniActivity.class);
            speak.setAction(Intent.ACTION_VIEW);
            speak.putExtra(OmniActivity.EXTRA_LISTEN_ONCE, true);
            speak.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent speakIntent = PendingIntent.getActivity(
                    this,
                    4102,
                    speak,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            notification = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("OmniDesk phone bridge")
                    .setContentText(
                            OmniPairing.token(this) == null || OmniPairing.token(this).isEmpty()
                                    ? "Standalone phone control ready"
                                    : (relayWsConnected ? "Connected for background control" : "Waiting for paired PC"))
                    .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                    .setContentIntent(speakIntent)
                    .addAction(new Notification.Action.Builder(
                            Icon.createWithResource(this, android.R.drawable.ic_btn_speak_now),
                            "Speak",
                            speakIntent).build())
                    .build();
        }

        boolean hasMic = liveVoiceActive
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                    | (hasMic ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
            try {
                startForeground(NOTICE_ID, notification, fgsType);
                return;
            } catch (SecurityException e) {
                Log.w(TAG, "specialUse|mic FGS rejected; falling back to specialUse", e);
                try {
                    startForeground(NOTICE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
                    return;
                } catch (Exception inner) {
                    Log.w(TAG, "specialUse FGS fallback failed", inner);
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 30 && hasMic) {
            try {
                startForeground(
                        NOTICE_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                return;
            } catch (SecurityException e) {
                Log.w(TAG, "microphone foreground service unavailable; falling back to dataSync", e);
            }
        }
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTICE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTICE_ID, notification);
        }
    }

    private void registerWithDesktopOnce() {
        try {
            String primaryBase = OmniPairing.base(this);
            String desktopToken = OmniPairing.token(this);
            if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
                return;
            }
            OkHttpClient client = new OkHttpClient.Builder()
                    .connectTimeout(3, TimeUnit.SECONDS)
                    .readTimeout(6, TimeUnit.SECONDS)
                    .build();
            List<String> bases = OmniPairing.orderedSavedBases(this, primaryBase);
            for (String base : bases) {
                if (!running) return;
                try {
                    String localIp = BridgePrefs.localAddressForPeer(this, base);
                    JSONObject body = new JSONObject()
                            .put("url", "http://" + localIp + ":" + PORT)
                            .put("token", BridgePrefs.token(this))
                            .put("port", PORT);
                    Request request = new Request.Builder()
                            .url(base.replaceAll("/+$", "") + "/api/remote/phone-bridge/register")
                            .header("Authorization", "Bearer " + desktopToken)
                            .post(RequestBody.create(body.toString(), MediaType.get("application/json; charset=utf-8")))
                            .build();
                    try (Response response = client.newCall(request).execute()) {
                        if (response.isSuccessful()) {
                            Log.i(TAG, "bridge registration OK via " + base);
                            return;
                        }
                    }
                } catch (Exception inner) {
                    Log.w(TAG, "bridge registration failed via " + base, inner);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "bridge registration error", e);
        }
    }

    private void connectRelayWebSocket() {
        if (!running || wsClient == null) return;
        String primaryBase = OmniPairing.base(this);
        String desktopToken = OmniPairing.token(this);
        if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
            return;
        }
        if (!wsConnecting.compareAndSet(false, true)) return;

        try {
            List<String> bases = OmniPairing.orderedSavedBases(this, primaryBase);
            for (String base : bases) {
                if (!running) break;
                try {
                    String cleanBase = base.replaceAll("/+$", "");
                    Request ticketReq = new Request.Builder()
                            .url(cleanBase + "/api/remote/sse-ticket")
                            .header("Authorization", "Bearer " + desktopToken)
                            .post(RequestBody.create("{}", MediaType.get("application/json; charset=utf-8")))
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
                    Request wsReq = new Request.Builder().url(wsUrl).build();
                    WebSocket old = relaySocket;
                    if (old != null) {
                        try { old.cancel(); } catch (Exception ignored) {}
                    }
                    relaySocket = wsClient.newWebSocket(wsReq, new RelayWsListener());
                    return;
                } catch (Exception inner) {
                    Log.w(TAG, "native WS connect attempt failed via " + base, inner);
                }
            }
            wsConnecting.set(false);
            scheduleWsReconnect();
        } catch (Exception e) {
            wsConnecting.set(false);
            scheduleWsReconnect();
        }
    }

    private void scheduleWsReconnect() {
        if (!running || scheduler == null || scheduler.isShutdown()) return;
        if (wsReconnectTask != null) wsReconnectTask.cancel(false);
        int retry = Math.min(wsRetryCount++, 4);
        long delaySec = Math.min(15L, 1L << retry);
        wsReconnectTask = scheduler.schedule(this::connectRelayWebSocket, delaySec, TimeUnit.SECONDS);
    }

    private final class RelayWsListener extends WebSocketListener {
        @Override
        public void onOpen(WebSocket webSocket, Response response) {
            relayWsConnected = true;
            wsConnecting.set(false);
            wsRetryCount = 0;
            Log.i(TAG, "native phone_bridge WebSocket connected");
            startForegroundSafe();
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
                    if (clients != null && !clients.isShutdown()) {
                        clients.execute(() -> {
                            try {
                                JSONObject resp = handleRequest(method, path, body, null, false);
                                int status = resp.optInt("status", 200);
                                JSONObject reply = new JSONObject()
                                        .put("type", "phone_bridge_response")
                                        .put("id", id)
                                        .put("status", status)
                                        .put("body", resp.toString());
                                webSocket.send(reply.toString());
                            } catch (Exception e) {
                                try {
                                    JSONObject err = new JSONObject()
                                            .put("type", "phone_bridge_response")
                                            .put("id", id)
                                            .put("status", 500)
                                            .put("body", new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage())).toString());
                                    webSocket.send(err.toString());
                                } catch (Exception ignored) {
                                }
                            }
                        });
                    }
                } else if ("event".equals(type)) {
                    String ev = msg.optString("event", "");
                    JSONObject data = msg.optJSONObject("data");
                    if ("action_event".equals(ev) && data != null) {
                        String device = "phone".equalsIgnoreCase(data.optString("device", "pc")) ? "phone" : "pc";
                        String label = data.optString("label", data.optString("toolName", "Working…"));
                        String status = data.optString("status", "");
                        boolean isRunning = "running".equals(status);
                        AutoControlService.updateExecutionOverlay(device, label, isRunning, OmniActivity.isActivityResumed());
                    } else if ("arbiter".equals(ev) && data != null && data.optBoolean("hardStopped", false)) {
                        AutoControlService.cancelActiveGesture();
                        AutoControlService.hideVoiceOverlay();
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "WS message parse error", e);
            }
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            relayWsConnected = false;
            wsConnecting.set(false);
            if (code != 4001 && running) {
                scheduleWsReconnect();
            }
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            relayWsConnected = false;
            wsConnecting.set(false);
            Log.w(TAG, "native phone_bridge WS failure: " + (t == null ? "unknown" : t.getMessage()));
            if (running) {
                scheduleWsReconnect();
            }
        }
    }

    private void acceptLoop() {
        while (running && server != null && !server.isClosed()) {
            try {
                Socket socket = server.accept();
                if (clients != null && !clients.isShutdown()) {
                    clients.execute(new ClientHandler(socket));
                }
            } catch (IOException e) {
                if (running) Log.w(TAG, "accept failed", e);
            }
        }
    }

    private JSONObject handleRequest(String method, String path, String body, String auth, boolean requireAuth) throws JSONException {
        JSONObject response = new JSONObject();
        try {
            if (requireAuth && !authorized(auth)) {
                response.put("ok", false);
                response.put("status", 401);
                response.put("error", "unauthorized");
                return response;
            }
            if ("GET".equals(method) && path.equals("/status")) {
                response.put("ok", true);
                response.put("bridge", "on");
                response.put("accessibility", AutoControlService.isEnabled());
                response.put("wsConnected", relayWsConnected);
                int[] realSize = AutoControlService.getRealDisplaySize(PhoneBridgeService.this);
                response.put("width", realSize[0]);
                response.put("height", realSize[1]);
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                response.put("screenOn", pm != null && pm.isInteractive());
                KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
                response.put("locked", km != null && km.isKeyguardLocked());
                if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    response.put("batteryOptimizationIgnored", pm.isIgnoringBatteryOptimizations(getPackageName()));
                }
                String activeApp = AutoControlService.activePackage();
                if (activeApp != null) response.put("activeApp", activeApp);
                if (AutoControlService.isEnabled()) {
                    String launcherApp = AutoControlService.get().resolveHomeLauncherPackage();
                    if (launcherApp != null) response.put("launcherApp", launcherApp);
                }
                response.put("address", "http://" + BridgePrefs.localAddress(PhoneBridgeService.this) + ":" + PORT);
                response.put("port", PORT);
                return response;
            }
            if ("GET".equals(method) && path.equals("/health")) {
                response.put("ok", true);
                response.put("accessibility", AutoControlService.isEnabled());
                response.put("wsConnected", relayWsConnected);
                return response;
            }
            if ("POST".equals(method) && path.equals("/stop")) {
                AutoControlService.cancelActiveGesture();
                response.put("ok", true);
                response.put("result", "stopped");
                return response;
            }
            if ("GET".equals(method) && path.equals("/ui")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                response.put("ok", true);
                response.put("tree", AutoControlService.get().uiTree());
                response.put("nodes", AutoControlService.get().uiNodes());
                String active = AutoControlService.activePackage();
                if (active != null) response.put("activeApp", active);
                String launcherApp = AutoControlService.get().resolveHomeLauncherPackage();
                if (launcherApp != null) response.put("launcherApp", launcherApp);
                return response;
            }
            if ("GET".equals(method) && path.equals("/screenshot")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                return AutoControlService.get().captureScreenshotJson();
            }
            if ("GET".equals(method) && path.equals("/apps")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                response.put("ok", true);
                response.put("apps", AutoControlService.get().listInstalledApps());
                return response;
            }
            if ("GET".equals(method) && path.equals("/browsers")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                response.put("ok", true);
                response.put("browsers", AutoControlService.get().listInstalledBrowsers());
                return response;
            }
            if ("GET".equals(method) && path.equals("/clipboard")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                response.put("ok", true);
                response.put("text", AutoControlService.get().readClipboard());
                return response;
            }

            JSONObject params = body == null || body.isEmpty() ? new JSONObject() : new JSONObject(body);
            if ("POST".equals(method) && path.equals("/clipboard")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                boolean ok = AutoControlService.get().writeClipboard(params.optString("text", ""));
                response.put("ok", ok);
                return response;
            }
            if ("POST".equals(method) && path.equals("/wake")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String res = AutoControlService.get().wakeScreen();
                boolean ok = "woke".equals(res) || "already_awake".equals(res);
                response.put("ok", ok);
                response.put("result", res);
                if (!ok) {
                    response.put("status", 500);
                    response.put("error", res);
                }
                return response;
            }
            if ("POST".equals(method) && path.equals("/tap")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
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
                String result = AutoControlService.get().tap(x, y);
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
            if ("POST".equals(method) && path.equals("/long_press")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                if (!params.has("x") || !params.has("y")) {
                    response.put("ok", false);
                    response.put("status", 400);
                    response.put("error", "x and y are required");
                    return response;
                }
                float x = (float) params.optDouble("x", 0);
                float y = (float) params.optDouble("y", 0);
                notifyExecOverlay("Long-pressing…", true);
                String result = AutoControlService.get().longPress(x, y);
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
            if ("POST".equals(method) && path.equals("/swipe")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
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
                String result = AutoControlService.get().swipe(x1, y1, x2, y2, duration);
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
            if ("POST".equals(method) && path.equals("/scroll")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String dir = params.optString("direction", "down");
                float x = (float) params.optDouble("x", 0);
                float y = (float) params.optDouble("y", 0);
                notifyExecOverlay("Scrolling " + dir + "…", true);
                String result = AutoControlService.get().scroll(dir, x, y);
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
            if ("POST".equals(method) && path.equals("/type")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String text = params.optString("text", "");
                boolean pressEnter = params.optBoolean("press_enter", false);
                boolean append = params.optBoolean("append", false);
                notifyExecOverlay("Typing on phone…", true);
                String result = AutoControlService.get().type(text, pressEnter, append);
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
            if ("POST".equals(method) && path.equals("/node_action")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String action = params.optString("action", "");
                String name = params.optString("name", "");
                String className = params.optString("class_name", "");
                int x = params.optInt("x", 0);
                int y = params.optInt("y", 0);
                String text = params.optString("text", "");
                notifyExecOverlay((name.isEmpty() ? action : (action + " " + name)), true);
                String result = AutoControlService.get().nodeAction(action, name, className, x, y, text);
                boolean ok = "clicked".equals(result) || "long_clicked".equals(result)
                        || "typed".equals(result) || "touched".equals(result);
                notifyExecOverlay(ok ? (name.isEmpty() ? result : name) : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && path.equals("/key")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String key = params.optString("key", "");
                notifyExecOverlay("Pressing " + key, true);
                String result = AutoControlService.get().globalKey(key);
                boolean ok = "key_sent".equals(result);
                notifyExecOverlay(ok ? "Pressed " + key : result, false);
                response.put("ok", ok);
                response.put("result", result);
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && path.equals("/launch")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String pkg = params.optString("package", "");
                notifyExecOverlay("Opening " + pkg + "…", true);
                String result = AutoControlService.get().launch(pkg);
                boolean ok = "launched".equals(result) || "launched_unconfirmed".equals(result);
                notifyExecOverlay(ok ? "Opened " + pkg : result, false);
                response.put("ok", ok);
                response.put("result", result);
                response.put("confirmed", "launched".equals(result));
                if (!ok) response.put("error", result);
                return response;
            }
            if ("POST".equals(method) && path.equals("/open_url")) {
                if (!AutoControlService.isEnabled()) return unavailable(response);
                String url = params.optString("url", "");
                String browser = params.optString("browser", params.optString("browser_package", "")).trim();
                notifyExecOverlay(browser.isEmpty() ? "Opening link…" : "Opening link in " + browser + "…", true);
                String result = AutoControlService.get().openUrl(url, browser);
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

    private void notifyExecOverlay(String caption, boolean isRunning) {
        AutoControlService.updateExecutionOverlay("phone", caption, isRunning, OmniActivity.isActivityResumed());
    }

    private JSONObject unavailable(JSONObject response) throws JSONException {
        response.put("ok", false);
        response.put("status", 503);
        response.put("error", "accessibility service not enabled");
        return response;
    }

    private boolean authorized(String auth) {
        if (auth == null) return false;
        String token = BridgePrefs.token(PhoneBridgeService.this);
        if (token == null || token.isEmpty()) return false;
        if (auth.startsWith("Bearer ")) auth = auth.substring(7);
        return MessageDigest.isEqual(
                auth.getBytes(StandardCharsets.UTF_8),
                token.getBytes(StandardCharsets.UTF_8));
    }

    private class ClientHandler implements Runnable {
        private final Socket socket;

        ClientHandler(Socket socket) {
            this.socket = socket;
        }

        private String readAsciiLine(InputStream in) throws IOException {
            ByteArrayOutputStream line = new ByteArrayOutputStream(128);
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') break;
                if (b != '\r') line.write(b);
                if (line.size() > 8192) throw new IOException("header line too long");
            }
            if (b == -1 && line.size() == 0) return null;
            return line.toString("ISO-8859-1");
        }

        @Override
        public void run() {
            try (Socket s = socket) {
                s.setSoTimeout(8000);
                BufferedInputStream in = new BufferedInputStream(s.getInputStream());
                String requestLine = readAsciiLine(in);
                if (requestLine == null) return;
                String[] parts = requestLine.split(" ");
                if (parts.length < 2) return;
                String method = parts[0];
                String path = parts[1].split("\\?")[0];

                Map<String, String> headers = new LinkedHashMap<>();
                int contentLength = 0;
                String line;
                while ((line = readAsciiLine(in)) != null && !line.isEmpty()) {
                    int colon = line.indexOf(':');
                    if (colon > 0) {
                        String name = line.substring(0, colon).trim().toLowerCase();
                        String value = line.substring(colon + 1).trim();
                        headers.put(name, value);
                        if (name.equals("content-length")) {
                            try {
                                contentLength = Integer.parseInt(value);
                            } catch (NumberFormatException ignored) {
                                contentLength = -1;
                            }
                        }
                    }
                }

                JSONObject response;
                if (contentLength < 0 || contentLength > MAX_BODY_BYTES) {
                    response = new JSONObject();
                    response.put("ok", false);
                    response.put("status", 413);
                    response.put("error", "payload too large or invalid content-length");
                } else {
                    byte[] bodyBytes = new byte[contentLength];
                    int offset = 0;
                    while (offset < contentLength) {
                        int read = in.read(bodyBytes, offset, contentLength - offset);
                        if (read < 0) break;
                        offset += read;
                    }
                    String bodyStr = new String(bodyBytes, 0, offset, StandardCharsets.UTF_8);
                    String auth = headers.get("authorization");
                    response = handleRequest(method, path, bodyStr, auth, true);
                }

                byte[] bytes = response.toString().getBytes(StandardCharsets.UTF_8);
                PrintStream ps = new PrintStream(s.getOutputStream(), false, "UTF-8");
                int statusCode = response.optInt("status", 200);
                ps.print("HTTP/1.1 " + statusCode + (statusCode == 200 ? " OK" : " Error") + "\r\n");
                ps.print("Content-Type: application/json; charset=utf-8\r\n");
                ps.print("Content-Length: " + bytes.length + "\r\n");
                ps.print("Connection: close\r\n\r\n");
                ps.write(bytes);
                ps.flush();
            } catch (Exception e) {
                Log.w(TAG, "request failed", e);
            }
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        relayWsConnected = false;
        BridgePrefs.setRunning(this, false);
        if (heartbeatTask != null) heartbeatTask.cancel(true);
        if (wsReconnectTask != null) wsReconnectTask.cancel(true);
        if (relaySocket != null) {
            try { relaySocket.close(1000, "Service stopped"); } catch (Exception ignored) {}
            relaySocket = null;
        }
        if (networkCallback != null) {
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
            networkCallback = null;
        }
        releaseLocks();
        if (server != null) {
            try { server.close(); } catch (IOException ignored) {}
        }
        if (scheduler != null) scheduler.shutdownNow();
        if (clients != null) clients.shutdownNow();
        super.onDestroy();
    }
}
