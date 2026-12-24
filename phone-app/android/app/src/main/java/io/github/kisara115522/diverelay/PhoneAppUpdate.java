package io.github.kisara115522.diverelay;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks GitHub Releases for a newer OmniDesk Phone APK, downloads it, and opens
 * the system installer. Android still asks for one Install tap. App data and pairing stay.
 */
final class PhoneAppUpdate {
    interface Listener {
        void onUpdateStatus(String message);
    }

    private static final String LATEST =
            "https://api.github.com/repos/Salamony4all/omnidesk/releases/latest";
    private static final Pattern APK_NAME =
            Pattern.compile("^OmniDeskPhone-([0-9]+\\.[0-9]+\\.[0-9]+)-omni-(debug|release)\\.apk$");
    private static boolean checking;
    private static String debugFeedUrl;

    static void setDebugFeed(String url) {
        debugFeedUrl = url;
    }

    private PhoneAppUpdate() {
    }

    static void check(Activity activity, Listener listener) {
        if (checking) return;
        checking = true;
        listener.onUpdateStatus("Checking for a phone app update…");
        new Thread(() -> {
            try {
                Result result = findNewerApk(activity);
                if (result == null) {
                    post(activity, listener, "Phone app is up to date.");
                    return;
                }
                post(activity, listener, "Downloading phone update " + result.version + "…");
                File apk = download(activity, result.url, result.fileName);
                activity.runOnUiThread(() -> install(activity, apk, listener));
            } catch (Exception e) {
                String message = e.getMessage() == null ? "Phone update check failed." : e.getMessage();
                post(activity, listener, message);
            } finally {
                checking = false;
            }
        }, "phone-app-update").start();
    }

    private static Result findNewerApk(Activity activity) throws Exception {
        String installed = installedVersion(activity);
        boolean debug = (activity.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debug && debugFeedUrl != null && !debugFeedUrl.isEmpty()) {
            JSONObject feed = new JSONObject(readUrl(debugFeedUrl));
            String version = feed.optString("version", "");
            String fileName = feed.optString("fileName", "");
            String url = feed.optString("url", "");
            if (version.isEmpty() || fileName.isEmpty() || url.isEmpty()) return null;
            if (compareVersions(version, installed) <= 0) return null;
            return new Result(version, fileName, url);
        }
        String wantKind = debug ? "debug" : "release";
        JSONObject release = new JSONObject(readUrl(LATEST));
        JSONArray assets = release.optJSONArray("assets");
        if (assets == null) return null;
        Result best = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset == null) continue;
            String name = asset.optString("name", "");
            Matcher match = APK_NAME.matcher(name);
            if (!match.matches() || !wantKind.equals(match.group(2))) continue;
            String version = match.group(1);
            if (compareVersions(version, installed) <= 0) continue;
            String url = asset.optString("browser_download_url", "");
            if (url.isEmpty()) continue;
            if (best == null || compareVersions(version, best.version) > 0) {
                best = new Result(version, name, url);
            }
        }
        return best;
    }

    private static String installedVersion(Activity activity) throws PackageManager.NameNotFoundException {
        PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
        String raw = info.versionName == null ? "0.0.0" : info.versionName;
        return raw.replace("-omni", "").trim();
    }

    static int compareVersions(String left, String right) {
        String[] a = left.split("\\.");
        String[] b = right.split("\\.");
        int n = Math.max(a.length, b.length);
        for (int i = 0; i < n; i++) {
            int av = i < a.length ? parsePart(a[i]) : 0;
            int bv = i < b.length ? parsePart(b[i]) : 0;
            if (av != bv) return av - bv;
        }
        return 0;
    }

    private static int parsePart(String part) {
        try {
            return Integer.parseInt(part.replaceAll("[^0-9].*$", ""));
        } catch (Exception e) {
            return 0;
        }
    }

    private static File download(Activity activity, String url, String fileName) throws Exception {
        File dir = new File(activity.getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("Could not save the phone update.");
        File out = new File(dir, fileName);
        HttpURLConnection connection = open(url);
        try (InputStream in = connection.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) >= 0) fos.write(buffer, 0, read);
        } finally {
            connection.disconnect();
        }
        if (out.length() < 1024) throw new Exception("The downloaded phone update was empty.");
        return out;
    }

    private static void install(Activity activity, File apk, Listener listener) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            listener.onUpdateStatus("Allow OmniDesk Phone to install updates, then open the app again. Android asks once.");
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            settings.setData(Uri.parse("package:" + activity.getPackageName()));
            activity.startActivity(settings);
            return;
        }
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        listener.onUpdateStatus("Android cannot install a phone app silently. Confirm the Android update prompt to finish. Pairing stays on this phone.");
        activity.startActivity(intent);
    }

    private static String readUrl(String url) throws Exception {
        HttpURLConnection connection = open(url);
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
            return body.toString();
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("Accept", "application/vnd.github+json");
        connection.setRequestProperty("User-Agent", "OmniDesk-Phone-Updater");
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
            connection.disconnect();
            throw new Exception(String.format(Locale.US, "Phone update check failed (%d).", code));
        }
        return connection;
    }

    private static void post(Activity activity, Listener listener, String message) {
        activity.runOnUiThread(() -> listener.onUpdateStatus(message));
    }

    private static final class Result {
        final String version;
        final String fileName;
        final String url;

        Result(String version, String fileName, String url) {
            this.version = version;
            this.fileName = fileName;
            this.url = url;
        }
    }
}
