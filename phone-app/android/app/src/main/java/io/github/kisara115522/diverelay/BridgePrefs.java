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
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(RUNNING, false);
    }

    static void setRunning(Context context, boolean value) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(RUNNING, value).apply();
    }

    static String localAddress(Context context) {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                List<InetAddress> addresses = Collections.list(ni.getInetAddresses());
                for (InetAddress address : addresses) {
                    if (address instanceof Inet4Address && !address.isLoopbackAddress()) {
                        return address.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return "127.0.0.1";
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