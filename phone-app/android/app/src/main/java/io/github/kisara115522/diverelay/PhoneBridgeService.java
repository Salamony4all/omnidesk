package io.github.kisara115522.diverelay;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Local HTTP bridge for the phone. The desktop/client sends short JSON commands and
 * the accessibility service performs them. Auth is a bearer token shown by the
 * onboarding screen. No ADB/debugger is involved.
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

    private ServerSocket server;
    private ExecutorService clients;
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
                OmniActivity.requestStopLiveVoiceFromSystem();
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
            try {
                server = new ServerSocket(PORT);
                Log.i(TAG, "listening on " + BridgePrefs.localAddress(this) + ":" + PORT);
                Thread registrar = new Thread(this::registerWithDesktop, "phone-bridge-register");
                registrar.setDaemon(true);
                registrar.start();
                Thread accept = new Thread(this::acceptLoop, "phone-bridge-accept");
                accept.setDaemon(true);
                accept.start();
            } catch (IOException e) {
                Log.e(TAG, "server bind failed", e);
                running = false;
                BridgePrefs.setRunning(this, false);
                stopForeground(true);
                stopSelf();
            }
        } else if (!isVoiceStateUpdateOnly) {
            Thread registrar = new Thread(this::registerWithDesktop, "phone-bridge-reregister");
            registrar.setDaemon(true);
            registrar.start();
        }
        return START_STICKY;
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
                    .setContentText("Tap Speak to listen once")
                    .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                    .setContentIntent(speakIntent)
                    .addAction(new Notification.Action.Builder(
                            Icon.createWithResource(this, android.R.drawable.ic_btn_speak_now),
                            "Speak",
                            speakIntent).build())
                    .build();
        }

        if (Build.VERSION.SDK_INT >= 30 && liveVoiceActive
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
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

    private void registerWithDesktop() {
        OkHttpClient client = new OkHttpClient.Builder()
                .connectTimeout(4, TimeUnit.SECONDS)
                .readTimeout(10, TimeUnit.SECONDS)
                .build();
        for (int attempt = 0; attempt < 8 && running; attempt++) {
            try {
                String primaryBase = OmniPairing.base(this);
                String desktopToken = OmniPairing.token(this);
                if (primaryBase == null || primaryBase.isEmpty() || desktopToken == null || desktopToken.isEmpty()) {
                    Thread.sleep(1000);
                    continue;
                }
                java.util.List<String> bases = OmniPairing.orderedSavedBases(this, primaryBase);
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
                            Log.i(TAG, "bridge registration HTTP " + response.code() + " via " + base);
                            if (response.isSuccessful()) return;
                        }
                    } catch (Exception inner) {
                        Log.w(TAG, "bridge registration failed via " + base, inner);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "bridge registration failed", e);
            }
            try {
                Thread.sleep(1500);
            } catch (InterruptedException ignored) {
                return;
            }
        }
    }

    private void acceptLoop() {
        while (running && server != null && !server.isClosed()) {
            try {
                Socket socket = server.accept();
                clients.execute(new ClientHandler(socket));
            } catch (IOException e) {
                if (running) Log.w(TAG, "accept failed", e);
            }
        }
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
                    put(response, "ok", false);
                    put(response, "status", 413);
                    put(response, "error", "payload too large or invalid content-length");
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
                    response = handle(method, path, bodyStr, auth);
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

        private JSONObject handle(String method, String path, String body, String auth) throws JSONException {
            JSONObject response = new JSONObject();
            try {
                if (!authorized(auth)) {
                    put(response, "ok", false);
                    put(response, "status", 401);
                    put(response, "error", "unauthorized");
                    return response;
                }
                if ("GET".equals(method) && path.equals("/status")) {
                    put(response, "ok", true);
                    put(response, "bridge", "on");
                    put(response, "accessibility", AutoControlService.isEnabled());
                    DisplayMetrics dm = getResources().getDisplayMetrics();
                    put(response, "width", dm.widthPixels);
                    put(response, "height", dm.heightPixels);
                    String activeApp = AutoControlService.activePackage();
                    if (activeApp != null) put(response, "activeApp", activeApp);
                    put(response, "address", "http://" + BridgePrefs.localAddress(PhoneBridgeService.this) + ":" + PORT);
                    put(response, "port", PORT);
                    return response;
                }
                if ("GET".equals(method) && path.equals("/health")) {
                    put(response, "ok", true);
                    put(response, "accessibility", AutoControlService.isEnabled());
                    return response;
                }
                if ("GET".equals(method) && path.equals("/ui")) {
                    if (!AutoControlService.isEnabled()) {
                        put(response, "ok", false);
                        put(response, "status", 503);
                        put(response, "error", "accessibility service not enabled");
                        return response;
                    }
                    put(response, "ok", true);
                    put(response, "tree", AutoControlService.get().uiTree());
                    put(response, "nodes", AutoControlService.get().uiNodes());
                    String active = AutoControlService.activePackage();
                    if (active != null) put(response, "activeApp", active);
                    return response;
                }
                JSONObject params = body == null || body.isEmpty() ? new JSONObject() : new JSONObject(body);
                if ("POST".equals(method) && path.equals("/tap")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    double x = params.optDouble("x", 0);
                    double y = params.optDouble("y", 0);
                    put(response, "ok", true);
                    put(response, "result", AutoControlService.get().tap((float) x, (float) y));
                    return response;
                }
                if ("POST".equals(method) && path.equals("/long_press")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    double x = params.optDouble("x", 0);
                    double y = params.optDouble("y", 0);
                    put(response, "ok", true);
                    put(response, "result", AutoControlService.get().longPress((float) x, (float) y));
                    return response;
                }
                if ("POST".equals(method) && path.equals("/swipe")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    float x1 = (float) params.optDouble("x", 0);
                    float y1 = (float) params.optDouble("y", 0);
                    float x2 = (float) params.optDouble("toX", params.optDouble("to_x", x1));
                    float y2 = (float) params.optDouble("toY", params.optDouble("to_y", y1));
                    int duration = params.optInt("durationMs", 280);
                    put(response, "ok", true);
                    put(response, "result", AutoControlService.get().swipe(x1, y1, x2, y2, duration));
                    return response;
                }
                if ("POST".equals(method) && path.equals("/type")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    String text = params.optString("text", "");
                    put(response, "ok", true);
                    put(response, "result", AutoControlService.get().type(text));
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
                    String result = AutoControlService.get().nodeAction(action, name, className, x, y, text);
                    boolean ok = "clicked".equals(result) || "long_clicked".equals(result) || "typed".equals(result);
                    put(response, "ok", ok);
                    put(response, "result", result);
                    if (!ok) put(response, "error", result);
                    return response;
                }
                if ("POST".equals(method) && path.equals("/key")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    String result = AutoControlService.get().globalKey(params.optString("key", ""));
                    boolean ok = "key_sent".equals(result);
                    put(response, "ok", ok);
                    put(response, "result", result);
                    if (!ok) put(response, "error", result);
                    return response;
                }
                if ("POST".equals(method) && path.equals("/launch")) {
                    if (!AutoControlService.isEnabled()) return unavailable(response);
                    String pkg = params.optString("package", "");
                    String result = AutoControlService.get().launch(pkg);
                    boolean ok = result != null && !result.startsWith("launch_failed") && !"package_missing".equals(result);
                    put(response, "ok", ok);
                    put(response, "result", result);
                    if (!ok) put(response, "error", result);
                    return response;
                }
                put(response, "ok", false);
                put(response, "status", 404);
                put(response, "error", "unknown endpoint");
                return response;
            } catch (JSONException e) {
                put(response, "ok", false);
                put(response, "status", 400);
                put(response, "error", "invalid JSON");
                return response;
            } catch (Exception e) {
                put(response, "ok", false);
                put(response, "status", 500);
                put(response, "error", String.valueOf(e.getMessage()));
                return response;
            }
        }

        private JSONObject unavailable(JSONObject response) throws JSONException {
            put(response, "ok", false);
            put(response, "status", 503);
            put(response, "error", "accessibility service not enabled");
            return response;
        }

        private void put(JSONObject target, String key, Object value) throws JSONException {
            target.put(key, value);
        }

        private boolean authorized(String auth) {
            if (auth == null) return false;
            String token = BridgePrefs.token(PhoneBridgeService.this);
            if (token == null || token.isEmpty()) return false;
            if (auth.startsWith("Bearer ")) auth = auth.substring(7);
            return MessageDigest.isEqual(
                    auth.getBytes(StandardCharsets.UTF_8),
                    token.getBytes(StandardCharsets.UTF_8)
            );
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        BridgePrefs.setRunning(this, false);
        if (server != null) {
            try { server.close(); } catch (IOException ignored) {}
        }
        if (clients != null) clients.shutdownNow();
        super.onDestroy();
    }
}