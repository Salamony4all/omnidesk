package io.github.kisara115522.diverelay;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * On-device voice actions that run with no PC session and no model key.
 * Opening apps, playing music, and drafting email use Android intents.
 * Tap, type, and Back need the user-granted Accessibility service.
 */
final class LocalPhoneVoice {
    static final class Result {
        final boolean ok;
        final boolean needsAccessibility;
        final String message;

        Result(boolean ok, boolean needsAccessibility, String message) {
            this.ok = ok;
            this.needsAccessibility = needsAccessibility;
            this.message = message;
        }
    }

    private static final Map<String, String> KNOWN_APPS = new LinkedHashMap<>();

    static {
        KNOWN_APPS.put("youtube music", "com.google.android.apps.youtube.music");
        KNOWN_APPS.put("google maps", "com.google.android.apps.maps");
        KNOWN_APPS.put("play store", "com.android.vending");
        KNOWN_APPS.put("chrome", "com.android.chrome");
        KNOWN_APPS.put("browser", "com.android.chrome");
        KNOWN_APPS.put("whatsapp", "com.whatsapp");
        KNOWN_APPS.put("messages", "com.google.android.apps.messaging");
        KNOWN_APPS.put("sms", "com.google.android.apps.messaging");
        KNOWN_APPS.put("youtube", "com.google.android.youtube");
        KNOWN_APPS.put("settings", "com.android.settings");
        KNOWN_APPS.put("spotify", "com.spotify.music");
        KNOWN_APPS.put("maps", "com.google.android.apps.maps");
        KNOWN_APPS.put("gmail", "com.google.android.gm");
        KNOWN_APPS.put("mail", "com.google.android.gm");
        KNOWN_APPS.put("email", "com.google.android.gm");
        KNOWN_APPS.put("telegram", "org.telegram.messenger");
        KNOWN_APPS.put("instagram", "com.instagram.android");
        KNOWN_APPS.put("camera", "com.android.camera2");
        KNOWN_APPS.put("clock", "com.google.android.deskclock");
        KNOWN_APPS.put("calculator", "com.google.android.calculator");
        KNOWN_APPS.put("calendar", "com.google.android.calendar");
        KNOWN_APPS.put("contacts", "com.google.android.contacts");
        KNOWN_APPS.put("phone", "com.google.android.dialer");
        KNOWN_APPS.put("photos", "com.google.android.apps.photos");
        KNOWN_APPS.put("files", "com.google.android.apps.nbu.files");
        KNOWN_APPS.put("music", "com.android.music");
    }

    private LocalPhoneVoice() {
    }

    static Result run(Context context, String transcript) {
        String text = transcript == null ? "" : transcript.trim();
        if (text.isEmpty()) return new Result(false, false, "I did not hear a command.");
        String lower = text.toLowerCase(Locale.US).replaceAll("[.!?]+$", "").trim();

        if (lower.matches("(?:go\\s+)?home")) return goHome(context);
        if (lower.matches("(?:go\\s+)?back")) return goBack(context);
        if (isEmailCommand(lower)) return draftEmail(context, text, lower);
        if (lower.startsWith("play ") || lower.equals("play") || lower.startsWith("play music")) {
            return playMusic(context, lower);
        }
        Matcher open = Pattern.compile("^(?:open|launch|start)\\s+(.+)$").matcher(lower);
        if (open.matches()) return openApp(context, open.group(1).trim());
        if (lower.startsWith("type ")) return typeText(context, text.substring(5).trim());

        return new Result(
                false,
                false,
                "I can open apps, play music, and draft email on this phone with no PC. "
                        + "Open OmniDesk Chat and add your Gemini API key under Settings → AI for full standalone voice and chat on this phone (no PC required).");
    }

    private static boolean isEmailCommand(String lower) {
        return lower.matches(".*\\b(?:draft|write|compose|send)\\b.*\\b(?:e-?mail|mail)\\b.*")
                || lower.startsWith("email ")
                || lower.startsWith("e-mail ")
                || lower.equals("email")
                || lower.equals("draft an email")
                || lower.equals("draft email");
    }

    private static Result goHome(Context context) {
        try {
            Intent home = new Intent(Intent.ACTION_MAIN);
            home.addCategory(Intent.CATEGORY_HOME);
            home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(home);
            return new Result(true, false, "Went to the home screen.");
        } catch (Exception e) {
            return new Result(false, false, "Could not go home: " + safe(e.getMessage()));
        }
    }

    private static Result goBack(Context context) {
        if (!A11yIpcClient.isEnabled(context)) {
            return new Result(false, true, "Turn on OmniDesk Accessibility to press Back. Developer options are not required.");
        }
        try {
            org.json.JSONObject res = A11yIpcClient.dispatch(
                    context,
                    "POST",
                    "/key",
                    new org.json.JSONObject().put("key", "BACK").toString(),
                    false);
            boolean ok = res.optBoolean("ok", false);
            return new Result(ok, false, ok ? "Pressed Back." : "Back did not run.");
        } catch (Exception e) {
            return new Result(false, false, "Back did not run.");
        }
    }

    private static Result typeText(Context context, String value) {
        if (value.isEmpty()) return new Result(false, false, "Say the text to type.");
        if (!A11yIpcClient.isEnabled(context)) {
            return new Result(false, true, "Turn on OmniDesk Accessibility to type inside apps. Developer options are not required.");
        }
        try {
            org.json.JSONObject res = A11yIpcClient.dispatch(
                    context,
                    "POST",
                    "/type",
                    new org.json.JSONObject().put("text", value).toString(),
                    false);
            boolean ok = res.optBoolean("ok", false);
            return new Result(ok, false, ok ? "Typed on the phone." : "Could not type: " + safe(res.optString("error", res.optString("result", ""))));
        } catch (Exception e) {
            return new Result(false, false, "Could not type: " + safe(e.getMessage()));
        }
    }

    private static Result openApp(Context context, String spokenName) {
        String name = spokenName.replaceAll("\\b(the|app)\\b", " ").replaceAll("\\s+", " ").trim();
        if ("settings".equals(name)) {
            return start(context, new Intent(Settings.ACTION_SETTINGS), "Opened Settings.");
        }
        String pkg = resolvePackage(context, name);
        if (pkg == null) {
            return new Result(false, false, "I could not find an app named " + name + " on this phone.");
        }
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(pkg);
        if (launch == null) {
            return new Result(false, false, name + " is not installed on this phone.");
        }
        return start(context, launch, "Opened " + name + ".");
    }

    private static Result playMusic(Context context, String lower) {
        String rest = lower.replaceFirst("^play\\s+", "").trim();
        String appName = null;
        String query = rest;
        Matcher inApp = Pattern.compile("^(.*?)\\s+(?:in|on|with)\\s+(.+)$").matcher(rest);
        if (inApp.matches()) {
            query = inApp.group(1).trim();
            appName = inApp.group(2).trim();
        } else if (KNOWN_APPS.containsKey(rest) || resolvePackage(context, rest) != null && rest.split("\\s+").length <= 3) {
            appName = rest;
            query = "";
        }
        if ("music".equals(query) || "a song".equals(query) || "some music".equals(query) || "songs".equals(query)) {
            query = "";
        }
        if (appName == null && query.isEmpty()) {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                long now = SystemClock.uptimeMillis();
                am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY, 0));
                am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY, 0));
                SystemClock.sleep(150);
                if (am.isMusicActive()) {
                    return new Result(true, false, "Playing music.");
                }
            }
        }
        if (appName != null) {
            appName = appName.replaceAll("\\b(the|app)\\b", " ").replaceAll("\\s+", " ").trim();
        }

        String pkg = appName == null ? null : resolvePackage(context, appName);
        boolean youtubeApp = pkg != null
                && context.getPackageManager().getLaunchIntentForPackage(pkg) != null
                && pkg.contains("youtube");
        if (appName != null && appName.contains("youtube")) {
            String searchQuery = query.isEmpty() ? "music" : query;
            Intent search = new Intent(Intent.ACTION_VIEW, Uri.parse(
                    "https://www.youtube.com/results?search_query=" + Uri.encode(searchQuery)));
            if (youtubeApp) search.setPackage(pkg);
            String where = youtubeApp ? appName : "YouTube in the browser";
            Result opened = start(context, search, "Playing " + searchQuery + " in " + where + ".");
            if (opened.ok) return opened;
        }
        if (appName != null && pkg == null) {
            return new Result(false, false, "I could not find " + appName + " on this phone.");
        }
        if (pkg != null && context.getPackageManager().getLaunchIntentForPackage(pkg) == null
                && !"com.android.settings".equals(pkg)) {
            return new Result(false, false, appName + " is not installed on this phone. A real phone with that app can play it.");
        }

        Intent play = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
        play.putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
        if (!query.isEmpty()) play.putExtra(android.app.SearchManager.QUERY, query);
        if (pkg != null) play.setPackage(pkg);
        play.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (play.resolveActivity(context.getPackageManager()) != null) {
            String label = appName == null ? "a music app" : appName;
            String message = query.isEmpty()
                    ? "Playing music in " + label + "."
                    : "Playing " + query + " in " + label + ".";
            Result started = start(context, play, message);
            if (started.ok) return started;
        }

        if (pkg != null) {
            Intent launch = context.getPackageManager().getLaunchIntentForPackage(pkg);
            if (launch != null) {
                String message = query.isEmpty()
                        ? "Opened " + appName + ". Pick a song there if playback did not start."
                        : "Opened " + appName + " for " + query + ". Search there if playback did not start.";
                return start(context, launch, message);
            }
        }

        String fallbackPkg = resolvePackage(context, "music");
        if (fallbackPkg != null) {
            Intent launch = context.getPackageManager().getLaunchIntentForPackage(fallbackPkg);
            if (launch != null) {
                String message = query.isEmpty()
                        ? "Opened Music on this phone."
                        : "Opened Music for " + query + ". This phone has no search-and-play handler for that app.";
                return start(context, launch, message);
            }
        }
        Intent music = new Intent(Intent.ACTION_MAIN);
        music.addCategory(Intent.CATEGORY_APP_MUSIC);
        music.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (music.resolveActivity(context.getPackageManager()) != null) {
            return start(context, music, "Opened the music app on this phone.");
        }
        return new Result(false, false, "No music app on this phone can play that. A real phone with the named app is needed.");
    }

    private static Result draftEmail(Context context, String original, String lower) {
        String to = "";
        String subject = "";
        String body = "";

        Matcher toMatch = Pattern.compile("\\bto\\s+(\\S+@\\S+|[^\\s]+(?:\\s+[^\\s]+){0,3}?)(?=\\s+(?:about|subject|saying|that|with)\\b|$)")
                .matcher(lower);
        if (toMatch.find()) to = toMatch.group(1).trim();

        Matcher about = Pattern.compile("\\b(?:about|subject)\\s+(.+?)(?=\\s+(?:saying|that)\\b|$)").matcher(lower);
        if (about.find()) subject = about.group(1).trim();

        Matcher saying = Pattern.compile("\\b(?:saying|that)\\s+(.+)$").matcher(original);
        if (saying.find()) body = saying.group(1).trim();
        if (body.isEmpty()) {
            Matcher sayingLower = Pattern.compile("\\b(?:saying|that)\\s+(.+)$").matcher(lower);
            if (sayingLower.find()) body = sayingLower.group(1).trim();
        }

        Uri uri = to.contains("@")
                ? Uri.parse("mailto:" + Uri.encode(to))
                : Uri.parse("mailto:");
        Intent email = new Intent(Intent.ACTION_SENDTO, uri);
        if (!to.isEmpty() && !to.contains("@")) {
            email.putExtra(Intent.EXTRA_EMAIL, new String[]{to});
        } else if (to.contains("@")) {
            email.putExtra(Intent.EXTRA_EMAIL, new String[]{to});
        }
        if (!subject.isEmpty()) email.putExtra(Intent.EXTRA_SUBJECT, subject);
        if (!body.isEmpty()) email.putExtra(Intent.EXTRA_TEXT, body);
        email.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        if (email.resolveActivity(context.getPackageManager()) == null) {
            String mailPkg = resolvePackage(context, "gmail");
            if (mailPkg == null) mailPkg = resolvePackage(context, "email");
            if (mailPkg == null) mailPkg = resolvePackage(context, "mail");
            if (mailPkg != null) {
                Intent launch = context.getPackageManager().getLaunchIntentForPackage(mailPkg);
                if (launch != null) {
                    return start(context, launch, "Opened the mail app. Finish the draft there.");
                }
            }
            return new Result(false, false, "No email app on this phone can draft a message. A real phone with Gmail or another mail app is needed.");
        }
        String message = to.isEmpty() ? "Opened an email draft." : "Opened an email draft to " + to + ".";
        return start(context, email, message);
    }

    private static String resolvePackage(Context context, String spoken) {
        if (spoken == null) return null;
        String name = spoken.toLowerCase(Locale.US).trim();
        if (name.isEmpty()) return null;
        String known = KNOWN_APPS.get(name);
        if (known != null) return known;
        for (Map.Entry<String, String> entry : KNOWN_APPS.entrySet()) {
            if (name.contains(entry.getKey())) return entry.getValue();
        }
        PackageManager pm = context.getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(launcher, 0);
        String best = null;
        for (ResolveInfo info : apps) {
            if (info.activityInfo == null) continue;
            CharSequence label = info.loadLabel(pm);
            if (label == null) continue;
            String labelText = label.toString().toLowerCase(Locale.US);
            if (labelText.equals(name) || labelText.contains(name) || name.contains(labelText)) {
                best = info.activityInfo.packageName;
                if (labelText.equals(name)) return best;
            }
        }
        return best;
    }

    private static Result start(Context context, Intent intent, String message) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return new Result(true, false, message);
        } catch (Exception e) {
            return new Result(false, false, "Could not start that task: " + safe(e.getMessage()));
        }
    }

    private static String safe(String message) {
        return message == null ? "" : message;
    }
}
