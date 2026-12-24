package io.github.kisara115522.diverelay;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/** OmniDesk Phone Remote pairing/token storage and small API helpers. */
public final class OmniPairing {
    private static final String TAG = "OmniPairing";
    private static final String PREFS = "omni_paired";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_BASE = "base";
    private static final String KEY_SESSION_CODE = "sessionCode";
    private static final String KEY_LABEL = "label";
    private static final String KEY_ALT_BASES = "altBases";
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");

    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .build();

    public static final class Input {
        public final String base;
        public final String code;
        public final String lan;
        public final String tunnel;
        Input(String base, String code) { this(base, code, null, null); }
        Input(String base, String code, String lan, String tunnel) {
            this.base = base;
            this.code = code;
            this.lan = lan;
            this.tunnel = tunnel;
        }
    }

    public static final class PairResult {
        public final String token;
        public final String base;
        public final String sessionCode;
        public final boolean revived;
        PairResult(String token, String base, String sessionCode, boolean revived) {
            this.token = token; this.base = base; this.sessionCode = sessionCode; this.revived = revived;
        }
    }

    private OmniPairing() {}

    private static SharedPreferences prefs(Context context) throws Exception {
        MasterKey masterKey = new MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build();
        return EncryptedSharedPreferences.create(
                context,
                PREFS,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM);
    }

    public static String token(Context context) {
        try { return prefs(context).getString(KEY_TOKEN, null); }
        catch (Exception e) { Log.w(TAG, "token read failed", e); return null; }
    }

    public static String base(Context context) {
        try { return prefs(context).getString(KEY_BASE, null); }
        catch (Exception e) { return null; }
    }

    public static List<String> alternateBases(Context context) {
        List<String> bases = new ArrayList<>();
        try {
            String raw = prefs(context).getString(KEY_ALT_BASES, "");
            if (raw == null || raw.isEmpty()) return bases;
            for (String part : raw.split("\n")) {
                String normalized = normalizeBase(part);
                if (normalized != null && !bases.contains(normalized)) bases.add(normalized);
            }
        } catch (Exception ignored) {
        }
        return bases;
    }

    public static void saveAlternateBases(Context context, List<String> bases) {
        try {
            StringBuilder joined = new StringBuilder();
            if (bases != null) {
                for (String base : bases) {
                    String normalized = normalizeBase(base);
                    if (normalized == null) continue;
                    if (joined.length() > 0) joined.append('\n');
                    joined.append(normalized);
                }
            }
            prefs(context).edit().putString(KEY_ALT_BASES, joined.toString()).commit();
        } catch (Exception e) {
            Log.e(TAG, "alternate base save failed", e);
        }
    }

    /** LAN HTTP first, then the scanned/manual address, then the HTTPS tunnel. */
    public static List<String> connectionCandidates(Input parsed, String manualBase, String savedBase) {
        LinkedHashSet<String> ordered = new LinkedHashSet<>();
        addCandidate(ordered, parsed == null ? null : parsed.lan);
        if (parsed != null && parsed.base != null && parsed.base.startsWith("http://")) {
            addCandidate(ordered, parsed.base);
        }
        addCandidate(ordered, manualBase);
        addCandidate(ordered, savedBase);
        addCandidate(ordered, parsed == null ? null : parsed.base);
        addCandidate(ordered, parsed == null ? null : parsed.tunnel);
        return new ArrayList<>(ordered);
    }

    private static void addCandidate(LinkedHashSet<String> ordered, String raw) {
        String normalized = normalizeBase(raw);
        if (normalized != null) ordered.add(normalized);
    }

    public static boolean shouldTryNextBase(Exception error) {
        String message = error == null || error.getMessage() == null ? "" : error.getMessage().toLowerCase();
        if (message.contains("invalid") || message.contains("expired") || message.contains("already")
                || message.contains("incorrect") || message.contains("wrong code")
                || message.contains("pairing failed (http")) {
            return false;
        }
        return true;
    }

    public static void save(Context context, String baseUrl, String token, String label) {
        save(context, baseUrl, token, "", label);
    }

    public static void save(Context context, String baseUrl, String token, String sessionCode, String label) {
        try {
            prefs(context).edit()
                    .putString(KEY_BASE, normalizeBase(baseUrl))
                    .putString(KEY_TOKEN, token)
                    .putString(KEY_SESSION_CODE, sessionCode == null ? "" : sessionCode)
                    .putString(KEY_LABEL, label == null ? "" : label)
                    .commit();
        } catch (Exception e) {
            Log.e(TAG, "token save failed", e);
        }
    }

    public static String sessionCode(Context context) {
        try { return prefs(context).getString(KEY_SESSION_CODE, ""); }
        catch (Exception e) { Log.w(TAG, "session code read failed", e); return ""; }
    }

    public static void clear(Context context) {
        try {
            prefs(context).edit().clear().commit();
        } catch (Exception e) {
            Log.e(TAG, "token clear failed", e);
        }
    }

    public static void rememberWorkingBase(Context context, String workingBase, List<String> candidates) {
        saveAlternateBases(context, candidates);
        try {
            prefs(context).edit().putString(KEY_BASE, normalizeBase(workingBase)).commit();
        } catch (Exception e) {
            Log.e(TAG, "working base save failed", e);
        }
    }

    /** Parses a full pairing link (origin + ?pair=...) or returns a code-only input. */
    public static Input parse(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        String withScheme = s;
        if (!withScheme.contains("://")) {
            if (withScheme.matches("^([0-9]{1,3}\\.){3}[0-9]{1,3}(:[0-9]{1,5})?$")
                    || withScheme.matches("^(localhost|\\S+):[0-9]{1,5}$")) {
                withScheme = "http://" + withScheme;
            } else {
                // A pairing code, not a URL.
                return new Input(null, s);
            }
        }
        try {
            URI uri = new URI(withScheme);
            String scheme = uri.getScheme();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                return new Input(null, s);
            }
            String base = origin(uri);
            String code = null;
            String lan = null;
            String tunnel = null;
            String query = uri.getQuery();
            if (query != null) {
                for (String part : query.split("&")) {
                    int eq = part.indexOf('=');
                    if (eq <= 0) continue;
                    String key = part.substring(0, eq);
                    String value = decode(part.substring(eq + 1));
                    if (key.equals("pair") || key.equals("session")) {
                        // The one-time QR token, or a session code, wins over the 6-digit code
                        // that the same QR also carries for manual fallback.
                        code = value;
                    } else if (code == null && key.equals("code")) {
                        code = value;
                    } else if (key.equals("lan")) {
                        lan = normalizeBase(value);
                    } else if (key.equals("tunnel")) {
                        tunnel = normalizeBase(value);
                    }
                }
            }
            if (code == null) {
                String frag = uri.getFragment();
                if (frag != null && (frag.startsWith("pair=") || frag.contains("."))) {
                    // Some hosts put the one-time token in the fragment.
                    for (String part : frag.split("&")) {
                        int eq = part.indexOf('=');
                        if (eq > 0 && (part.substring(0, eq).equals("pair") || part.substring(0, eq).equals("code"))) {
                            code = decode(part.substring(eq + 1));
                            break;
                        }
                    }
                }
            }
            return new Input(base, code, lan, tunnel);
        } catch (Exception e) {
            return new Input(null, s);
        }
    }

    private static String decode(String value) {
        try {
            return java.net.URLDecoder.decode(value, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return value;
        }
    }

    private static String origin(URI uri) {
        int port = uri.getPort();
        return uri.getScheme() + "://" + uri.getHost() + (port > 0 ? ":" + port : "");
    }

    public static String normalizeBase(String input) {
        if (input == null) return null;
        String s = input.trim();
        if (s.isEmpty()) return null;
        if (!s.contains("://")) s = "http://" + s;
        try {
            URI uri = new URI(s);
            String scheme = uri.getScheme();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) return null;
            if (uri.getHost() == null || uri.getHost().isEmpty()) return null;
            return origin(uri);
        } catch (Exception e) {
            return null;
        }
    }

    public static PairResult exchange(Context context, String baseUrl, String code, String label) throws IOException, JSONException {
        String base = normalizeBase(baseUrl);
        if (base == null) throw new IOException("Invalid PC address. Use http://host:port or https://host:port.");
        if (code == null || code.trim().isEmpty()) throw new IOException("Enter the pairing code or scan the QR code.");
        JSONObject body = new JSONObject()
                .put("code", code.trim())
                .put("deviceLabel", label == null || label.isEmpty() ? "Android phone" : label);
        Request request = new Request.Builder()
                .url(base + "/api/remote/pair/exchange")
                .post(RequestBody.create(body.toString(), JSON))
                .build();
        try (Response response = HTTP.newCall(request).execute()) {
            String text = response.body() == null ? "" : response.body().string();
            JSONObject json;
            try {
                json = new JSONObject(text);
            } catch (Exception e) {
                throw new IOException("HTTP " + response.code() + ": " + shortText(text));
            }
            if (!response.isSuccessful() || !json.optBoolean("ok", false) || json.isNull("token")) {
                throw new IOException(json.optString("error", "Pairing failed (HTTP " + response.code() + ")"));
            }
            String token = json.getString("token");
            String sessionCode = json.optString("sessionCode", "");
            if (sessionCode.isEmpty()) {
                JSONObject device = json.optJSONObject("device");
                if (device != null) sessionCode = device.optString("sessionCode", "");
            }
            save(context, base, token, sessionCode, label);
            return new PairResult(token, base, sessionCode, json.optBoolean("revived", false));
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Pairing failed: " + e.getMessage(), e);
        }
    }

    public static String fetchTicket(Context context, String baseUrl, String token) throws IOException {
        String base = normalizeBase(baseUrl);
        if (base == null) throw new IOException("Invalid PC address.");
        if (token == null || token.isEmpty()) throw new IOException("Not paired.");
        Request request = new Request.Builder()
                .url(base + "/api/remote/sse-ticket")
                .header("Authorization", "Bearer " + token)
                .post(RequestBody.create("", JSON))
                .build();
        try (Response response = HTTP.newCall(request).execute()) {
            String text = response.body() == null ? "" : response.body().string();
            JSONObject json;
            try {
                json = new JSONObject(text);
            } catch (Exception e) {
                throw new IOException("HTTP " + response.code() + ": " + shortText(text));
            }
            if (!response.isSuccessful() || json.isNull("ticket")) {
                throw new IOException(json.optString("error", "Could not open the stream (HTTP " + response.code() + ")"));
            }
            return json.getString("ticket");
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Could not open the stream: " + e.getMessage(), e);
        }
    }

    public static String wsUrl(String baseUrl, String ticket) {
        String base = normalizeBase(baseUrl);
        if (base == null || ticket == null || ticket.isEmpty()) return null;
        String scheme = base.startsWith("https://") ? "wss://" : "ws://";
        String rest = base.substring(base.indexOf("://") + 3);
        String encoded = ticket;
        try {
            encoded = java.net.URLEncoder.encode(ticket, StandardCharsets.UTF_8.name());
        } catch (Exception ignored) {
        }
        return scheme + rest + "/api/remote/ws?ticket=" + encoded;
    }

    public static JSONObject fetchBootstrap(String baseUrl, String token) throws IOException, JSONException {
        String base = normalizeBase(baseUrl);
        if (base == null) throw new IOException("Invalid PC address.");
        if (token == null || token.isEmpty()) throw new IOException("Not paired.");
        Request request = new Request.Builder()
                .url(base + "/api/remote/bootstrap")
                .header("Authorization", "Bearer " + token)
                .get()
                .build();
        try (Response response = HTTP.newCall(request).execute()) {
            String text = response.body() == null ? "" : response.body().string();
            JSONObject json;
            try {
                json = new JSONObject(text);
            } catch (Exception e) {
                throw new IOException("HTTP " + response.code() + ": " + shortText(text));
            }
            if (!response.isSuccessful() || !json.optBoolean("ok", false)) {
                throw new IOException(json.optString("error", "Could not read session status (HTTP " + response.code() + ")"));
            }
            return json;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Could not read session status: " + e.getMessage(), e);
        }
    }

    public static JSONObject setTarget(Context context, String baseUrl, String token, String target) throws IOException, JSONException {
        return postJson(context, baseUrl, token, "/api/remote/target",
                new JSONObject().put("target", target));
    }

    public static JSONObject voiceCommand(Context context, String baseUrl, String token, String transcript) throws IOException, JSONException {
        return postJson(context, baseUrl, token, "/api/remote/voice-command",
                new JSONObject().put("transcript", transcript));
    }

    private static JSONObject postJson(Context context, String baseUrl, String token, String path, JSONObject body) throws IOException {
        String base = normalizeBase(baseUrl);
        if (base == null) throw new IOException("Invalid PC address.");
        if (token == null || token.isEmpty()) throw new IOException("Not paired.");
        Request request = new Request.Builder()
                .url(base + path)
                .header("Authorization", "Bearer " + token)
                .post(RequestBody.create(body.toString(), JSON))
                .build();
        try (Response response = HTTP.newCall(request).execute()) {
            String text = response.body() == null ? "" : response.body().string();
            JSONObject json;
            try {
                json = new JSONObject(text);
            } catch (Exception e) {
                throw new IOException("HTTP " + response.code() + ": " + shortText(text));
            }
            if (!response.isSuccessful() || !json.optBoolean("ok", true)) {
                throw new IOException(json.optString("error", "Request failed (HTTP " + response.code() + ")"));
            }
            return json;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e.getMessage(), e);
        }
    }

    private static String shortText(String text) {
        if (text == null) return "";
        return text.length() > 240 ? text.substring(0, 240) + "..." : text;
    }
}