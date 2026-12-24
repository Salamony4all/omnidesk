package io.github.kisara115522.diverelay;

import java.net.URI;
import java.util.Locale;

/** Locked-state messages provide hints only. Never accept a URL from the server. */
final class RemoteLogin {
    private RemoteLogin() {}

    static String host(String savedOrigin, Boolean tailnet) {
        if (Boolean.FALSE.equals(tailnet) || savedOrigin == null || savedOrigin.isEmpty()) return null;
        try {
            URI uri = URI.create(savedOrigin);
            String host = uri.getHost();
            int port = uri.getPort();
            if (host == null || port < 1024 || port > 65535 || host.length()>253 ||
                !savedOrigin.equals("https://" + host + ":" + port)) return null;
            host = host.toLowerCase(Locale.ROOT);
            String[] names = host.split("\\.",-1);
            if (names.length!=4 || !names[2].equals("ts") || !names[3].equals("net")) return null;
            for (String part:names) {
                if (part.isEmpty() || part.length()>63 || part.startsWith("-") ||
                    part.endsWith("-") || !part.matches("[a-z0-9-]+")) return null;
            }
            return host;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    static String viewerAddress(String savedOrigin, Boolean tailnet) {
        String name=host(savedOrigin,tailnet);
        return name==null ? null : "vnc://"+name+":5900";
    }

    static final class ReturnCheck {
        private String origin;
        private boolean left;
        void opening(String saved) {origin=saved;left=false;}
        void background() {left=origin!=null;}
        void cancel() {origin=null;left=false;}
        boolean consume(String saved) {
            boolean match=left && origin!=null && origin.equals(saved);
            cancel();
            return match;
        }
    }
}
