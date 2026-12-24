package io.github.kisara115522.diverelay;

import android.util.Log;

import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicLong;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/** OmniDesk bidirectional WebSocket stream: binary JPEG frames + JSON input/control. */
public final class OmniLink {
    public interface Listener {
        void onHello(JSONObject hello);
        void onFrame(byte[] jpeg, int width, int height, long seq);
        void onAck(long seq, boolean ok, String error, String action);
        void onTarget(JSONObject targetState);
        void onLocked(boolean locked, String message);
        void onError(String message, boolean rePair);
        void onClosed(String reason);
    }

    private static final String TAG = "OmniLink";
    private final String wsUrl;
    private final Listener listener;
    private final OkHttpClient client;
    private volatile WebSocket socket;
    private volatile boolean open;
    private final AtomicLong inputSeq = new AtomicLong();

    public OmniLink(String wsUrl, Listener listener) {
        this.wsUrl = wsUrl;
        this.listener = listener;
        this.client = new OkHttpClient.Builder()
                .pingInterval(20, java.util.concurrent.TimeUnit.SECONDS)
                .build();
    }

    public void connect() {
        Request request = new Request.Builder().url(wsUrl).build();
        socket = client.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, okhttp3.Response response) {
                open = true;
                Log.i(TAG, "WS open");
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                handleText(text);
            }

            @Override
            public void onMessage(WebSocket webSocket, ByteString data) {
                handleBinary(data.toByteArray());
            }

            @Override
            public void onClosing(WebSocket webSocket, int code, String reason) {
                open = false;
                webSocket.close(1000, null);
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                open = false;
                listener.onClosed(code + " " + reason);
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, okhttp3.Response response) {
                open = false;
                boolean rePair = response != null && (response.code() == 401 || response.code() == 403 || codeEquals(response.code(), 1008));
                listener.onError(t.getMessage() == null ? "Connection failed" : t.getMessage(), rePair);
            }
        });
    }

    private static boolean codeEquals(int code, int expected) {
        return code == expected;
    }

    private void handleText(String text) {
        if (text == null || text.isEmpty()) return;
        try {
            JSONObject json = new JSONObject(text);
            String type = json.optString("type", "");
            switch (type) {
                case "stream_hello":
                    listener.onHello(json);
                    break;
                case "input_ack":
                    listener.onAck(
                            json.optLong("seq", 0L),
                            json.optBoolean("ok", false),
                            json.optString("error", null),
                            json.optString("action", null));
                    break;
                case "control_target": {
                    JSONObject data = json.optJSONObject("data");
                    listener.onTarget(data != null ? data : json);
                    break;
                }
                case "locked":
                    listener.onLocked(json.optBoolean("locked", false), json.optString("message", ""));
                    break;
                case "error":
                case "error_message":
                    listener.onError(json.optString("error", json.optString("message", "Stream error")),
                            json.optBoolean("rePair", false));
                    break;
                default:
                    Log.d(TAG, "WS message: " + type);
                    break;
            }
        } catch (Exception e) {
            Log.d(TAG, "Bad text message: " + text, e);
        }
    }

    private void handleBinary(byte[] data) {
        try {
            if (data == null || data.length < 9) return;
            ByteBuffer buffer = ByteBuffer.wrap(data);
            int headerLength = buffer.getInt(); // big-endian
            if (headerLength <= 0 || headerLength > 16_384 || 4L + headerLength > data.length) return;
            byte[] header = new byte[headerLength];
            buffer.get(header);
            JSONObject meta = new JSONObject(new String(header, StandardCharsets.UTF_8));
            int jpegLength = data.length - 4 - headerLength;
            if (jpegLength <= 0) return;
            byte[] jpeg = new byte[jpegLength];
            buffer.get(jpeg);
            listener.onFrame(jpeg, meta.optInt("width", 0), meta.optInt("height", 0), meta.optLong("seq", 0L));
        } catch (Exception e) {
            Log.d(TAG, "Bad binary frame", e);
        }
    }

    public boolean isOpen() {
        return open;
    }

    public boolean sendInput(String action, Integer x, Integer y, Integer toX, Integer toY,
                            String text, String keys, Integer delta) {
        if (!open) return false;
        try {
            JSONObject json = new JSONObject();
            json.put("type", "input");
            json.put("seq", inputSeq.incrementAndGet());
            json.put("ts", System.currentTimeMillis());
            json.put("action", action);
            if (x != null) json.put("x", x);
            if (y != null) json.put("y", y);
            if (toX != null) json.put("toX", toX);
            if (toY != null) json.put("toY", toY);
            if (toX != null) json.put("to_x", toX);
            if (toY != null) json.put("to_y", toY);
            if (text != null) json.put("text", text);
            if (keys != null) json.put("keys", keys);
            if (delta != null) json.put("delta", delta);
            return socket.send(json.toString());
        } catch (Exception e) {
            Log.w(TAG, "send input failed", e);
            return false;
        }
    }

    public void sendCancelDrag() {
        if (open && socket != null) socket.send("{\"type\":\"cancel_drag\"}");
    }

    public void sendRequestFrame() {
        if (open && socket != null) socket.send("{\"type\":\"stream_config\",\"paused\":false,\"forceFrame\":true}");
    }

    public void close() {
        open = false;
        if (socket != null) {
            socket.close(1000, "client_disconnect");
            socket = null;
        }
    }
}