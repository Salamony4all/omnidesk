package io.github.kisara115522.diverelay;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.content.SharedPreferences;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.List;

final class BridgePrefs {
    static final String PREFS = "omni_bridge";
    static final String TOKEN = "token";
    static final String RUNNING = "running";

    private BridgePrefs() {
    }

    static String token(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String token = p.getString(TOKEN, null);
        if (token == null || token.isEmpty()) {
            token = newToken();
            p.edit().putString(TOKEN, token).apply();
        }
        return token;
    }

    static boolean running(Context context) {
        // Return true live in-memory service state instead of stale disk SharedPreferences
        // so terminated processes never report a phantom running bridge.
        return PhoneBridgeService.isServiceRunning();
    }

    static void setRunning(Context context, boolean value) {
        // Clear any legacy persisted RUNNING flag; live state is tracked on PhoneBridgeService.
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(RUNNING).apply();
        } catch (Exception ignored) {
        }
    }

    static String localAddress(Context context) {
        return localAddressForPeer(context, null);
    }

    static String localAddressForPeer(Context context, String peerBaseUrl) {
        String peerPrefix = ipv4Prefix24(extractHost(peerBaseUrl));
        String bestAddress = null;
        int bestScore = Integer.MIN_VALUE;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase(java.util.Locale.US);
                List<InetAddress> addresses = Collections.list(ni.getInetAddresses());
                for (InetAddress address : addresses) {
                    if (!(address instanceof Inet4Address) || address.isLoopbackAddress()) continue;
                    String host = address.getHostAddress();
                    if (host == null || host.startsWith("127.") || host.startsWith("169.254.")) continue;

                    int score = scoreInterface(name, host, peerPrefix);
                    if (score > bestScore) {
                        bestScore = score;
                        bestAddress = host;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return bestAddress != null ? bestAddress : "127.0.0.1";
    }

    static boolean hasHotspotInterface() {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase(java.util.Locale.US);
                boolean hotspotName = name.startsWith("swlan") || name.startsWith("ap")
                        || name.startsWith("softap") || name.equals("wlan1")
                        || name.startsWith("rndis");
                if (!hotspotName) continue;
                for (InetAddress address : Collections.list(ni.getInetAddresses())) {
                    if (address instanceof Inet4Address && !address.isLoopbackAddress()) {
                        String host = address.getHostAddress();
                        if (host != null && isPrivateLan(host)) return true;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private static int scoreInterface(String name, String host, String peerPrefix) {
        int score = 0;
        if (peerPrefix != null && host.startsWith(peerPrefix)) {
            score += 200;
        }
        if (name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap")
                || name.startsWith("softap") || name.startsWith("rndis")
                || name.startsWith("eth") || name.startsWith("en")) {
            score += 100;
        } else if (name.startsWith("tun") || name.startsWith("tailscale")) {
            score += 60;
        } else if (name.startsWith("rmnet") || name.startsWith("ccmni")
                || name.startsWith("pdp") || name.startsWith("ppp") || name.startsWith("dummy")) {
            score -= 50;
        } else {
            score += 20;
        }
        if (isPrivateLan(host)) {
            score += 30;
        }
        return score;
    }

    private static boolean isPrivateLan(String ip) {
        if (ip == null) return false;
        if (ip.startsWith("192.168.")) return true;
        if (ip.startsWith("10.")) return true;
        if (ip.startsWith("172.")) {
            String[] parts = ip.split("\\.");
            if (parts.length == 4) {
                try {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {
                }
            }
        }
        return false;
    }

    private static String extractHost(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return null;
        try {
            java.net.URI uri = new java.net.URI(rawUrl.trim());
            return uri.getHost();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String ipv4Prefix24(String host) {
        if (host == null) return null;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return null;
        for (String p : parts) {
            try {
                int n = Integer.parseInt(p);
                if (n < 0 || n > 255) return null;
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return parts[0] + "." + parts[1] + "." + parts[2] + ".";
    }

    static boolean accessibilityEnabled(Context context) {
        try {
            android.view.accessibility.AccessibilityManager am =
                    (android.view.accessibility.AccessibilityManager) context.getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (am == null) return false;
            android.content.ComponentName component = new android.content.ComponentName(context, AutoControlService.class);
            for (AccessibilityServiceInfo info : am.getEnabledAccessibilityServiceList(
                    android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
                if (info == null || info.getResolveInfo() == null || info.getResolveInfo().serviceInfo == null) continue;
                if (new android.content.ComponentName(
                        info.getResolveInfo().serviceInfo.packageName,
                        info.getResolveInfo().serviceInfo.name).equals(component)) {
                    return true;
                }
            }
            String enabled = android.provider.Settings.Secure.getString(
                    context.getContentResolver(),
                    android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (enabled == null || enabled.isEmpty()) return false;
            String flat = component.flattenToString();
            String shortFlat = component.flattenToShortString();
            for (String entry : enabled.split(":")) {
                if (flat.equalsIgnoreCase(entry) || shortFlat.equalsIgnoreCase(entry)) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    static String tokenValue(Context context) {
        return token(context);
    }

    private static String newToken() {
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        return android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP);
    }
}