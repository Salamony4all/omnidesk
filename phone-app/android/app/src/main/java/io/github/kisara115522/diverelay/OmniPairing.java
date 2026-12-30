package io.github.kisara115522.diverelay;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.util.Log;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/** OmniDesk Phone Remote pairing/token storage, network-aware endpoint selection, and API helpers. */
public final class OmniPairing {
    private static final String TAG = "OmniPairing";
    private static final String PREFS = "omni_paired";
    private static final String FAST_FLAGS_PREFS = "omni_fast_flags";
    private static final String KEY_FAST_AUTO_CONNECT_PC = "autoConnectPc";
    private static final String KEY_FAST_INITIALIZED = "initialized";
    private static volatile SharedPreferences cachedEncryptedPrefs;
    private static final Object PREFS_LOCK = new Object();
    private static final String KEY_TOKEN = "token";
    private static final String KEY_BASE = "base";
    private static final String KEY_SESSION_CODE = "sessionCode";
    private static final String KEY_LABEL = "label";
    private static final String KEY_ALT_BASES = "altBases";
    private static final String KEY_STANDALONE_API_KEY = "standaloneApiKey";
    private static final String KEY_STANDALONE_SETTINGS = "standaloneSettings";
    private static final String KEY_STANDALONE_CHAT = "standaloneChatHistory";
    private static final String KEY_PREFERRED_MODE = "preferredMode";
    public static final String MODE_STANDALONE = "standalone";
    public static final String MODE_PC = "pc";
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");

    /** Fast connect timeout for private LAN IPs so firewalled or off-subnet addresses fail over quickly. */
    private static final OkHttpClient HTTP_LAN = new OkHttpClient.Builder()
            .connectTimeout(2500, TimeUnit.MILLISECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .writeTimeout(8, TimeUnit.SECONDS)
            .build();

    /** Standard timeout for HTTPS tunnels and public endpoints over 4G/5G or Wi-Fi. */
    private static final OkHttpClient HTTP_TUNNEL = new OkHttpClient.Builder()
            .connectTimeout(7, TimeUnit.SECONDS)
            .readTimeout(18, TimeUnit.SECONDS)
            .writeTimeout(18, TimeUnit.SECONDS)
            .build();

    public static final class Input {
        public final String base;
        public final String code;
        public final String lan;
        public final String tunnel;
        public final List<String> extraLans;

        Input(String base, String code) {
            this(base, code, null, null, Collections.emptyList());
        }

        Input(String base, String code, String lan, String tunnel) {
            this(base, code, lan, tunnel, Collections.emptyList());
        }

        Input(String base, String code, String lan, String tunnel, List<String> extraLans) {
            this.base = base;
            this.code = code;
            this.lan = lan;
            this.tunnel = tunnel;
            this.extraLans = extraLans == null
                    ? Collections.emptyList()
                    : Collections.unmodifiableList(new ArrayList<>(extraLans));
        }
    }

    public static final class PairResult {
        public final String token;
        public final String base;
        public final String sessionCode;
        public final boolean revived;

        PairResult(String token, String base, String sessionCode, boolean revived) {
            this.token = token;
            this.base = base;
            this.sessionCode = sessionCode;
            this.revived = revived;
        }
    }

    private OmniPairing() {}

    private static OkHttpClient clientFor(String baseUrl) {
        return isPrivateHostUrl(baseUrl) ? HTTP_LAN : HTTP_TUNNEL;
    }

    public static boolean isOnWifi(Context context) {
        if (context == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    public static boolean isOnCellular(Context context) {
        if (context == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null
                        && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                        && !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    public static String networkBadge(Context context) {
        boolean wifi = isOnWifi(context);
        boolean cellular = isOnCellular(context);
        if (wifi) return "Wi-Fi";
        if (cellular && BridgePrefs.hasHotspotInterface()) return "Hotspot · 5G";
        if (cellular) return "Mobile Data";
        return "Offline";
    }

    public static boolean isPrivateHostUrl(String rawUrl) {
        String normalized = normalizeBase(rawUrl);
        if (normalized == null) return false;
        try {
            URI uri = new URI(normalized);
            String host = uri.getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.US);
            if (lower.equals("localhost") || lower.endsWith(".local") || lower.startsWith("127.")) return true;
            if (lower.startsWith("192.168.") || lower.startsWith("10.")) return true;
            if (lower.startsWith("172.")) {
                String[] parts = lower.split("\\.");
                if (parts.length == 4) {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                }
            }
            return false;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean isHttpsTunnelUrl(String rawUrl) {
        String normalized = normalizeBase(rawUrl);
        return normalized != null && normalized.startsWith("https://") && !isPrivateHostUrl(normalized);
    }

    public static String describeBase(String rawUrl) {
        String normalized = normalizeBase(rawUrl);
        if (normalized == null) return "your PC";
        if (isHttpsTunnelUrl(normalized)) return "HTTPS tunnel";
        if (isPrivateHostUrl(normalized)) return "Wi-Fi LAN";
        try {
            URI uri = new URI(normalized);
            return uri.getHost() == null ? "your PC" : uri.getHost();
        } catch (Exception ignored) {
            return "your PC";
        }
    }

    private static SharedPreferences fastPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(FAST_FLAGS_PREFS, Context.MODE_PRIVATE);
    }

    private static void syncFastAutoConnectFlag(Context context, boolean autoConnect) {
        if (context == null) return;
        try {
            fastPrefs(context).edit()
                    .putBoolean(KEY_FAST_AUTO_CONNECT_PC, autoConnect)
                    .putBoolean(KEY_FAST_INITIALIZED, true)
                    .apply();
        } catch (Throwable ignored) {
        }
    }

    private static SharedPreferences prefs(Context context) throws Exception {
        SharedPreferences existing = cachedEncryptedPrefs;
        if (existing != null) return existing;
        Context appCtx = context.getApplicationContext();
        synchronized (PREFS_LOCK) {
            if (cachedEncryptedPrefs != null) return cachedEncryptedPrefs;
            MasterKey masterKey = new MasterKey.Builder(appCtx)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build();
            cachedEncryptedPrefs = EncryptedSharedPreferences.create(
                    appCtx,
                    PREFS,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM);
            return cachedEncryptedPrefs;
        }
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

    /**
     * Orders saved + alternate bases using the current phone network:
     * prefers HTTPS tunnel on mobile data / hotspot, and LAN HTTP on Wi-Fi.
     */
    public static List<String> orderedSavedBases(Context context, String preferredBase) {
        LinkedHashSet<String> all = new LinkedHashSet<>();
        addCandidate(all, preferredBase);
        addCandidate(all, base(context));
        for (String alt : alternateBases(context)) {
            addCandidate(all, alt);
        }
        boolean preferTunnel = context != null && !isOnWifi(context);
        List<String> tunnels = new ArrayList<>();
        List<String> lans = new ArrayList<>();
        List<String> others = new ArrayList<>();
        for (String candidate : all) {
            if (isHttpsTunnelUrl(candidate)) tunnels.add(candidate);
            else if (isPrivateHostUrl(candidate)) lans.add(candidate);
            else others.add(candidate);
        }
        List<String> ordered = new ArrayList<>(all.size());
        if (preferTunnel) {
            ordered.addAll(tunnels);
            ordered.addAll(others);
            ordered.addAll(lans);
        } else {
            ordered.addAll(lans);
            ordered.addAll(others);
            ordered.addAll(tunnels);
        }
        return ordered;
    }

    /** Backward-compatible 3-arg helper (defaults to LAN first). */
    public static List<String> connectionCandidates(Input parsed, String manualBase, String savedBase) {
        return connectionCandidates(null, parsed, manualBase, savedBase);
    }

    /**
     * Network-aware candidate ordering:
     * - On Mobile Data / Hotspot (not on Wi-Fi): tries HTTPS tunnel first to avoid 10s cellular-to-LAN hangs.
     * - On Wi-Fi: tries primary + secondary LAN HTTP first (fast 2.5s timeout each), then falls back to HTTPS tunnel.
     */
    public static List<String> connectionCandidates(Context context, Input parsed, String manualBase, String savedBase) {
        LinkedHashSet<String> ordered = new LinkedHashSet<>();
        boolean preferTunnel = context != null && !isOnWifi(context);

        if (preferTunnel) {
            addCandidate(ordered, parsed == null ? null : parsed.tunnel);
            if (parsed != null && isHttpsTunnelUrl(parsed.base)) {
                addCandidate(ordered, parsed.base);
            }
            addCandidate(ordered, manualBase);
            addCandidate(ordered, parsed == null ? null : parsed.lan);
            if (parsed != null) {
                for (String extra : parsed.extraLans) addCandidate(ordered, extra);
            }
            addCandidate(ordered, parsed == null ? null : parsed.base);
            addCandidate(ordered, savedBase);
        } else {
            addCandidate(ordered, parsed == null ? null : parsed.lan);
            if (parsed != null && parsed.base != null && parsed.base.startsWith("http://")) {
                addCandidate(ordered, parsed.base);
            }
            if (parsed != null) {
                for (String extra : parsed.extraLans) addCandidate(ordered, extra);
            }
            addCandidate(ordered, manualBase);
            addCandidate(ordered, parsed == null ? null : parsed.tunnel);
            addCandidate(ordered, parsed == null ? null : parsed.base);
            addCandidate(ordered, savedBase);
        }
        return new ArrayList<>(ordered);
    }

    private static void addCandidate(LinkedHashSet<String> ordered, String raw) {
        String normalized = normalizeBase(raw);
        if (normalized != null) ordered.add(normalized);
    }

    public static boolean shouldTryNextBase(Exception error) {
        String message = error == null || error.getMessage() == null ? "" : error.getMessage().toLowerCase(Locale.US);
        if (message.contains("invalid") || message.contains("expired") || message.contains("already")
                || message.contains("incorrect") || message.contains("wrong code")
                || message.contains("too many pairing")
                || message.contains("currently disabled")
                || message.contains("pairing failed (http")) {
            return false;
        }
        return true;
    }

    /** Translates raw OkHttp/socket exceptions into clear, actionable guidance for Wi-Fi, Hotspot & 5G. */
    public static String friendlyError(Context context, Exception error, List<String> triedBases) {
        String raw = error == null || error.getMessage() == null ? "" : error.getMessage().trim();
        String lower = raw.toLowerCase(Locale.US);
        if (!shouldTryNextBase(error) && !raw.isEmpty()) {
            return raw;
        }
        boolean hadTunnel = false;
        if (triedBases != null) {
            for (String b : triedBases) {
                if (isHttpsTunnelUrl(b)) {
                    hadTunnel = true;
                    break;
                }
            }
        }
        boolean onWifi = isOnWifi(context);
        boolean onCellular = isOnCellular(context);
        boolean hotspot = BridgePrefs.hasHotspotInterface();

        boolean networkFailure = lower.contains("failed to connect")
                || lower.contains("timeout")
                || lower.contains("timed out")
                || lower.contains("unable to resolve host")
                || lower.contains("network is unreachable")
                || lower.contains("no route to host")
                || lower.contains("econnrefused")
                || lower.contains("connection refused")
                || lower.contains("ehostunreach")
                || lower.contains("socket");

        if (networkFailure || raw.isEmpty()) {
            if (!onWifi && (onCellular || hotspot) && !hadTunnel) {
                return "Phone is on Hotspot / mobile data and this QR only has a local PC IP. On your PC, click \"Enable 5G / Hotspot\" (wait for green), then scan the updated QR.";
            }
            if (!onWifi && (onCellular || hotspot)) {
                return "Could not reach your PC's HTTPS tunnel. Make sure OmniDesk is open on your PC with \"Hotspot / 5G On\" green, tap New Code, and scan again.";
            }
            if (onWifi && !hadTunnel) {
                return "Could not reach your PC over Wi-Fi (Windows Firewall or different network). Click \"Enable 5G / Hotspot\" on your PC and re-scan the QR.";
            }
            return "Could not reach your PC. Check that OmniDesk is running and Phone Remote is enabled, then scan a fresh QR.";
        }
        return raw;
    }

    public static void save(Context context, String baseUrl, String token, String label) {
        save(context, baseUrl, token, "", label);
    }

    public static void save(Context context, String baseUrl, String token, String sessionCode, String label) {
        try {
            String normalizedBase = normalizeBase(baseUrl);
            prefs(context).edit()
                    .putString(KEY_BASE, normalizedBase)
                    .putString(KEY_TOKEN, token)
                    .putString(KEY_SESSION_CODE, sessionCode == null ? "" : sessionCode)
                    .putString(KEY_LABEL, label == null ? "" : label)
                    .putString(KEY_PREFERRED_MODE, MODE_PC)
                    .commit();
            boolean hasCreds = token != null && !token.trim().isEmpty()
                    && normalizedBase != null && !normalizedBase.trim().isEmpty();
            syncFastAutoConnectFlag(context, hasCreds);
        } catch (Exception e) {
            Log.e(TAG, "token save failed", e);
        }
    }

    public static String preferredMode(Context context) {
        try {
            SharedPreferences p = prefs(context);
            String mode = p.getString(KEY_PREFERRED_MODE, MODE_STANDALONE);
            String t = p.getString(KEY_TOKEN, null);
            String b = p.getString(KEY_BASE, null);
            if (MODE_PC.equals(mode) && t != null && !t.trim().isEmpty() && b != null && !b.trim().isEmpty()) {
                syncFastAutoConnectFlag(context, true);
                return MODE_PC;
            }
            syncFastAutoConnectFlag(context, false);
            return MODE_STANDALONE;
        } catch (Exception e) {
            return MODE_STANDALONE;
        }
    }

    public static void setPreferredMode(Context context, String mode) {
        try {
            String normalized = MODE_PC.equalsIgnoreCase(mode) ? MODE_PC : MODE_STANDALONE;
            SharedPreferences p = prefs(context);
            p.edit().putString(KEY_PREFERRED_MODE, normalized).commit();
            boolean autoConnect = MODE_PC.equals(normalized)
                    && p.getString(KEY_TOKEN, null) != null
                    && p.getString(KEY_BASE, null) != null;
            syncFastAutoConnectFlag(context, autoConnect);
        } catch (Exception e) {
            Log.w(TAG, "preferred mode save failed", e);
        }
    }

    public static boolean shouldAutoConnectPc(Context context) {
        if (context == null) return false;
        try {
            SharedPreferences fast = fastPrefs(context);
            if (fast.getBoolean(KEY_FAST_INITIALIZED, false)) {
                return fast.getBoolean(KEY_FAST_AUTO_CONNECT_PC, false);
            }
        } catch (Throwable ignored) {
        }
        return MODE_PC.equals(preferredMode(context));
    }

    public static String sessionCode(Context context) {
        try { return prefs(context).getString(KEY_SESSION_CODE, ""); }
        catch (Exception e) { Log.w(TAG, "session code read failed", e); return ""; }
    }

    public static String standaloneApiKey(Context context) {
        try { return prefs(context).getString(KEY_STANDALONE_API_KEY, ""); }
        catch (Exception e) { Log.w(TAG, "standalone API key read failed", e); return ""; }
    }

    public static void saveStandaloneApiKey(Context context, String apiKey) {
        try {
            String clean = apiKey == null ? "" : apiKey.trim();
            SharedPreferences.Editor ed = prefs(context).edit();
            if (clean.isEmpty()) ed.remove(KEY_STANDALONE_API_KEY);
            else ed.putString(KEY_STANDALONE_API_KEY, clean);
            ed.commit();
        } catch (Exception e) {
            Log.e(TAG, "standalone API key save failed", e);
        }
    }

    public static String standaloneSettings(Context context) {
        try { return prefs(context).getString(KEY_STANDALONE_SETTINGS, ""); }
        catch (Exception e) { Log.w(TAG, "standalone settings read failed", e); return ""; }
    }

    public static void saveStandaloneSettings(Context context, String json) {
        try {
            String clean = json == null ? "" : json.trim();
            SharedPreferences.Editor ed = prefs(context).edit();
            if (clean.isEmpty()) ed.remove(KEY_STANDALONE_SETTINGS);
            else ed.putString(KEY_STANDALONE_SETTINGS, clean);
            ed.commit();
        } catch (Exception e) {
            Log.e(TAG, "standalone settings save failed", e);
        }
    }

    public static String standaloneChatHistory(Context context) {
        try { return prefs(context).getString(KEY_STANDALONE_CHAT, ""); }
        catch (Exception e) { Log.w(TAG, "standalone chat read failed", e); return ""; }
    }

    public static void saveStandaloneChatHistory(Context context, String json) {
        try {
            String clean = json == null ? "" : json.trim();
            SharedPreferences.Editor ed = prefs(context).edit();
            if (clean.isEmpty()) ed.remove(KEY_STANDALONE_CHAT);
            else ed.putString(KEY_STANDALONE_CHAT, clean);
            ed.commit();
        } catch (Exception e) {
            Log.e(TAG, "standalone chat save failed", e);
        }
    }

    public static void clear(Context context) {
        try {
            // Preserve standalone Gemini API key, settings, and chat history when unpairing a PC.
            prefs(context).edit()
                    .remove(KEY_TOKEN)
                    .remove(KEY_BASE)
                    .remove(KEY_SESSION_CODE)
                    .remove(KEY_LABEL)
                    .remove(KEY_ALT_BASES)
                    .putString(KEY_PREFERRED_MODE, MODE_STANDALONE)
                    .commit();
            syncFastAutoConnectFlag(context, false);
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

    /**
     * Merges fresh LAN, Tailscale, and HTTPS tunnel endpoints into saved alternate bases.
     * When a new trycloudflare.com tunnel URL arrives, stale trycloudflare.com entries
     * are replaced so failover always targets the current live tunnel.
     */
    public static void mergeAlternateBases(Context context, List<String> incomingBases) {
        if (context == null || incomingBases == null || incomingBases.isEmpty()) return;
        String newTunnel = null;
        for (String raw : incomingBases) {
            String normalized = normalizeBase(raw);
            if (normalized != null && normalized.toLowerCase(Locale.US).contains(".trycloudflare.com")) {
                newTunnel = normalized;
            }
        }
        LinkedHashSet<String> merged = new LinkedHashSet<>();
        for (String raw : incomingBases) {
            String normalized = normalizeBase(raw);
            if (normalized != null) merged.add(normalized);
        }
        for (String existing : alternateBases(context)) {
            if (newTunnel != null
                    && existing.toLowerCase(Locale.US).contains(".trycloudflare.com")
                    && !existing.equalsIgnoreCase(newTunnel)) {
                continue;
            }
            merged.add(existing);
        }
        saveAlternateBases(context, new ArrayList<>(merged));
    }

    private static void mergeEndpointsObject(Context context, JSONObject json) {
        if (json == null) return;
        JSONObject endpoints = json.optJSONObject("endpoints");
        if (endpoints == null) return;
        List<String> incoming = new ArrayList<>();
        String tunnel = endpoints.optString("tunnel", "");
        if (!tunnel.isEmpty() && !"null".equals(tunnel)) incoming.add(tunnel);
        String lan = endpoints.optString("lan", "");
        if (!lan.isEmpty() && !"null".equals(lan)) incoming.add(lan);
        org.json.JSONArray extraLans = endpoints.optJSONArray("extraLans");
        if (extraLans != null) {
            for (int i = 0; i < extraLans.length(); i++) {
                String item = extraLans.optString(i, "");
                if (!item.isEmpty() && !"null".equals(item)) incoming.add(item);
            }
        }
        if (!incoming.isEmpty()) {
            mergeAlternateBases(context, incoming);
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
            List<String> extraLans = new ArrayList<>();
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
                    } else if (key.equals("lans")) {
                        for (String item : value.split(",")) {
                            String norm = normalizeBase(item);
                            if (norm != null && !extraLans.contains(norm)) extraLans.add(norm);
                        }
                    } else if (key.equals("tunnel")) {
                        tunnel = normalizeBase(value);
                    }
                }
            }
            if (code == null) {
                String frag = uri.getFragment();
                if (frag != null && (frag.startsWith("pair=") || frag.contains("."))) {
                    for (String part : frag.split("&")) {
                        int eq = part.indexOf('=');
                        if (eq > 0 && (part.substring(0, eq).equals("pair") || part.substring(0, eq).equals("code"))) {
                            code = decode(part.substring(eq + 1));
                            break;
                        }
                    }
                }
            }
            return new Input(base, code, lan, tunnel, extraLans);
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
        try (Response response = clientFor(base).newCall(request).execute()) {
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
            mergeEndpointsObject(context, json);
            return new PairResult(token, base, sessionCode, json.optBoolean("revived", false));
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Pairing failed: " + e.getMessage(), e);
        }
    }

    /**
     * Rotates the Bearer token and refreshes session state without re-pairing.
     * Throws a non-retriable 401 message only when reviving via a saved sessionCode
     * is explicitly rejected as revoked by the host PC.
     */
    public static PairResult revive(
            Context context,
            String baseUrl,
            String bearerToken,
            String sessionCode,
            String label) throws IOException {
        String base = normalizeBase(baseUrl);
        if (base == null) throw new IOException("Invalid PC address.");
        boolean hasCode = sessionCode != null && !sessionCode.trim().isEmpty();
        boolean hasToken = bearerToken != null && !bearerToken.trim().isEmpty();
        if (!hasCode && !hasToken) {
            throw new IOException("No saved session to revive.");
        }
        try {
            JSONObject body = new JSONObject();
            if (hasCode) body.put("sessionCode", sessionCode.trim());
            body.put("deviceLabel", label == null || label.isEmpty() ? "Android phone" : label);
            Request.Builder reqBuilder = new Request.Builder()
                    .url(base + "/api/remote/revive")
                    .post(RequestBody.create(body.toString(), JSON));
            if (hasToken) {
                reqBuilder.header("Authorization", "Bearer " + bearerToken.trim());
            }
            try (Response response = clientFor(base).newCall(reqBuilder.build()).execute()) {
                String text = response.body() == null ? "" : response.body().string();
                JSONObject json = null;
                try {
                    json = new JSONObject(text);
                } catch (Exception ignored) {
                }
                if (response.code() == 401 && hasCode) {
                    String err = json != null ? json.optString("error", "") : "";
                    throw new IOException(
                            err.isEmpty() ? "Session revoked on host PC (HTTP 401)" : err);
                }
                if (!response.isSuccessful() || json == null || !json.optBoolean("ok", false) || json.isNull("token")) {
                    String err = json != null ? json.optString("error", "") : "";
                    throw new IOException(
                            err.isEmpty() ? "Reconnect failed (HTTP " + response.code() + ")" : err);
                }
                String freshToken = json.getString("token");
                String resolvedCode = sessionCode == null ? "" : sessionCode.trim();
                JSONObject device = json.optJSONObject("device");
                if (device != null) {
                    String devCode = device.optString("sessionCode", "");
                    if (!devCode.isEmpty()) resolvedCode = devCode;
                }
                save(context, base, freshToken, resolvedCode, label);
                mergeEndpointsObject(context, json);
                return new PairResult(freshToken, base, resolvedCode, true);
            }
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Reconnect failed: " + e.getMessage(), e);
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
        try (Response response = clientFor(base).newCall(request).execute()) {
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
        try (Response response = clientFor(base).newCall(request).execute()) {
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
        try (Response response = clientFor(base).newCall(request).execute()) {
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