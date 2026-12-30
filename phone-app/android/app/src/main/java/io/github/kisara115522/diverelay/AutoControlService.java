package io.github.kisara115522.diverelay;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.ColorSpace;
import android.graphics.Path;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Phone-side actuator for the no-ADB bridge.
 *
 * Supports multi-window Accessibility UI scanning, API 30+ screenshots with zero ADB,
 * screen wake, gesture pass-through around the floating orb overlay, fuzzy app launching,
 * deep-links/settings intents, clipboard sync, IME enter, and cross-device execution overlay.
 */
public class AutoControlService extends AccessibilityService {
    private static final String TAG = "AutoControl";
    private static final int MAX_UI_NODES = 400;
    private static final int MAX_UI_DEPTH = 28;

    private static volatile AutoControlService instance;
    private static volatile boolean remoteActivityResumed;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static Runnable pendingReturnRunnable;
    private FloatingVoiceOrbOverlay voiceOverlay;
    private AccessibilityWsRelay wsRelay;
    private ExecutorService screenshotExecutor;
    private ExecutorService overlayPlacementExecutor;
    private volatile List<android.graphics.Rect> cachedObstacleRects = java.util.Collections.emptyList();
    private volatile long lastOverlayFloatScanAtMs;
    private volatile CountDownLatch activeGestureLatch;
    private volatile boolean activeGestureCancelled;

    static void setRemoteActivityResumed(boolean resumed) {
        remoteActivityResumed = resumed;
    }

    static boolean isRemoteActivityResumed() {
        return remoteActivityResumed;
    }

    private void sendInternalEvent(String action, String extraKey, boolean extraValue) {
        try {
            Intent intent = new Intent(action);
            intent.setPackage(getPackageName());
            if (extraKey != null) {
                intent.putExtra(extraKey, extraValue);
            }
            sendBroadcast(intent);
        } catch (Throwable t) {
            Log.w(TAG, "Internal broadcast failed: " + action, t);
        }
    }

    private final FloatingVoiceOrbOverlay.Callbacks fallbackOverlayCallbacks =
            new FloatingVoiceOrbOverlay.Callbacks() {
                @Override
                public void onOpenApp() {
                    try {
                        Intent intent = new Intent(getApplicationContext(), OmniActivity.class);
                        intent.setAction(Intent.ACTION_MAIN);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                                | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                        startActivity(intent);
                    } catch (Exception e) {
                        Log.w(TAG, "Unable to open OmniActivity from overlay", e);
                    }
                }

                @Override
                public void onToggleAiMute() {
                    sendInternalEvent(A11yControlProvider.ACTION_OVERLAY_TOGGLE_AI_MUTE, null, false);
                }

                @Override
                public void onStopSession(boolean hardStop) {
                    cancelActiveGesture();
                    sendInternalEvent(
                            A11yControlProvider.ACTION_OVERLAY_STOP,
                            A11yControlProvider.EXTRA_HARD_STOP,
                            hardStop);
                    if (!isRemoteActivityResumed()) {
                        AccessibilityWsRelay.requestRemoteAbort(getApplicationContext(), hardStop);
                    }
                }
            };

    public static AutoControlService get() {
        return instance;
    }

    public static boolean isEnabled() {
        return instance != null;
    }

    public static void cancelActiveGesture() {
        AutoControlService service = instance;
        if (service == null) return;
        service.activeGestureCancelled = true;
        CountDownLatch latch = service.activeGestureLatch;
        if (latch != null) {
            latch.countDown();
        }
    }

    public static boolean showVoiceOverlayWithDefaultCallbacks(
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        AutoControlService service = instance;
        if (service == null) return false;
        service.ensureVoiceOverlay().show(service.fallbackOverlayCallbacks, target, caption, connecting, aiMuted);
        return true;
    }

    public static void syncRelayConfig(
            boolean autoConnectPc,
            String base,
            String token,
            List<String> altBases) {
        AccessibilityWsRelay.updateSyncedConfig(autoConnectPc, base, token, altBases);
        AutoControlService service = instance;
        if (service != null && service.wsRelay != null && autoConnectPc) {
            service.wsRelay.triggerReconnectIfNeeded();
        }
    }

    public static boolean showVoiceOverlay(
            FloatingVoiceOrbOverlay.Callbacks callbacks,
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        AutoControlService service = instance;
        if (service == null) return false;
        service.ensureVoiceOverlay().show(callbacks, target, caption, connecting, aiMuted);
        return true;
    }

    public static void updateVoiceOverlayState(
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        AutoControlService service = instance;
        if (service == null) return;
        FloatingVoiceOrbOverlay overlay = service.voiceOverlay;
        if (overlay != null) {
            overlay.updateState(target, caption, connecting, aiMuted);
        }
    }

    public static void updateVoiceOverlayLevels(float userLevel, float aiLevel, boolean aiMuted) {
        AutoControlService service = instance;
        if (service == null) return;
        FloatingVoiceOrbOverlay overlay = service.voiceOverlay;
        if (overlay != null) {
            overlay.updateLevels(userLevel, aiLevel, aiMuted);
        }
    }

    public static void updateExecutionOverlay(
            String device,
            String caption,
            boolean running,
            boolean activityResumed) {
        updateExecutionOverlay(device, caption, running, activityResumed, null);
    }

    public static void updateExecutionOverlay(
            String device,
            String caption,
            boolean running,
            boolean activityResumed,
            String model) {
        AutoControlService service = instance;
        if (service == null) return;
        FloatingVoiceOrbOverlay overlay = service.ensureVoiceOverlay();
        if (model != null && !model.trim().isEmpty()) {
            overlay.setActiveModel(model.trim());
        }
        if (activityResumed) {
            overlay.hide();
            return;
        }
        if (overlay.isVoiceModeShowing()) {
            // Keep active Live Voice controls & AI mute state intact; refresh target, model & activity stream
            overlay.updateCaptionAndTarget(device, caption);
            overlay.appendActivity(caption, running);
            return;
        }
        overlay.showExecution(service.fallbackOverlayCallbacks, device, caption, running, model);
        service.scheduleOverlayFloatToEmptyArea(overlay);
    }

    public static void updateOverlayModel(String model) {
        AutoControlService service = instance;
        if (service == null || model == null || model.trim().isEmpty()) return;
        FloatingVoiceOrbOverlay overlay = service.voiceOverlay;
        if (overlay != null) {
            overlay.setActiveModel(model.trim());
        }
    }

    public static boolean returnToOmniApp(android.content.Context context) {
        android.content.Context ctx = context != null ? context.getApplicationContext() : instance;
        if (ctx == null) return false;
        try {
            cancelPendingReturn();
            if (isRemoteActivityResumed()) {
                return false;
            }
            String active = activePackage();
            if (ctx.getPackageName().equals(active)) {
                return false;
            }
            Intent intent = new Intent(ctx, OmniActivity.class);
            intent.setAction(Intent.ACTION_MAIN);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            ctx.startActivity(intent);
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "returnToOmniApp failed", t);
            return false;
        }
    }

    public static void returnToOmniAppDelayed(final android.content.Context context, long delayMs) {
        cancelPendingReturn();
        pendingReturnRunnable = () -> {
            pendingReturnRunnable = null;
            returnToOmniApp(context);
        };
        mainHandler.postDelayed(pendingReturnRunnable, Math.max(150L, delayMs));
    }

    public static void cancelPendingReturn() {
        if (pendingReturnRunnable != null) {
            mainHandler.removeCallbacks(pendingReturnRunnable);
            pendingReturnRunnable = null;
        }
    }

    public static void detachActivityCallbacks() {
        AutoControlService service = instance;
        if (service == null) return;
        FloatingVoiceOrbOverlay overlay = service.voiceOverlay;
        if (overlay != null) {
            overlay.replaceCallbacks(service.fallbackOverlayCallbacks);
        }
    }

    public static void hideVoiceOverlay() {
        AutoControlService service = instance;
        if (service == null) return;
        FloatingVoiceOrbOverlay overlay = service.voiceOverlay;
        if (overlay != null) {
            overlay.hide();
        }
    }

    private synchronized FloatingVoiceOrbOverlay ensureVoiceOverlay() {
        if (voiceOverlay == null) {
            voiceOverlay = new FloatingVoiceOrbOverlay(this);
        }
        return voiceOverlay;
    }

    private void setOverlayPassThrough(boolean enabled) {
        FloatingVoiceOrbOverlay overlay = voiceOverlay;
        if (overlay != null && overlay.isAttached()) {
            overlay.setPassThrough(enabled);
        }
    }

    private synchronized ExecutorService ensureOverlayPlacementExecutor() {
        if (overlayPlacementExecutor == null || overlayPlacementExecutor.isShutdown()) {
            overlayPlacementExecutor = Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "omni-a11y-overlay-scan");
                t.setDaemon(true);
                return t;
            });
        }
        return overlayPlacementExecutor;
    }

    private void scheduleOverlayFloatToEmptyArea(final FloatingVoiceOrbOverlay overlay) {
        if (overlay == null) return;
        long now = SystemClock.uptimeMillis();
        if (now - lastOverlayFloatScanAtMs < 900L) return;
        lastOverlayFloatScanAtMs = now;
        try {
            ensureOverlayPlacementExecutor().execute(() -> {
                final java.util.List<android.graphics.Rect> rects = collectInteractiveObstacleRects();
                cachedObstacleRects = rects;
                mainHandler.post(() -> {
                    try {
                        if (instance == AutoControlService.this && overlay.isAttached()) {
                            overlay.floatToEmptyArea(rects, 0f, 0f, false);
                        }
                    } catch (Throwable ignored) {
                    }
                });
            });
        } catch (Throwable ignored) {
        }
    }

    /**
     * Collects up to 36 visible interactive/editable node bounds from the active
     * window on a background thread with strict node & time budgets so the main
     * Accessibility Binder thread is never blocked.
     */
    private java.util.List<android.graphics.Rect> collectInteractiveObstacleRects() {
        java.util.List<android.graphics.Rect> rects = new java.util.ArrayList<>();
        AccessibilityNodeInfo root = null;
        try {
            root = getRootInActiveWindow();
            if (root == null) return rects;
            long deadline = SystemClock.uptimeMillis() + 80L;
            int visited = 0;
            java.util.ArrayDeque<AccessibilityNodeInfo> queue = new java.util.ArrayDeque<>();
            queue.add(root);
            while (!queue.isEmpty() && rects.size() < 36 && visited < 120) {
                if (SystemClock.uptimeMillis() > deadline) break;
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) continue;
                visited++;
                try {
                    if (isVoiceOverlayNode(node)) continue;
                    boolean important = node.isClickable() || node.isEditable() || node.isCheckable();
                    if (important && node.isVisibleToUser()) {
                        android.graphics.Rect r = new android.graphics.Rect();
                        node.getBoundsInScreen(r);
                        if (!r.isEmpty() && r.width() > 24 && r.height() > 24) {
                            rects.add(r);
                        }
                    }
                    int count = node.getChildCount();
                    for (int i = 0; i < count; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) queue.add(child);
                    }
                } finally {
                    if (node != root) node.recycle();
                }
            }
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo remaining = queue.poll();
                if (remaining != null && remaining != root) {
                    try { remaining.recycle(); } catch (Throwable ignored) {}
                }
            }
        } catch (Throwable ignored) {
        } finally {
            if (root != null) {
                try { root.recycle(); } catch (Throwable ignored) {}
            }
        }
        return rects;
    }

    public static String activePackage() {
        AutoControlService service = instance;
        if (service == null) return null;
        AccessibilityNodeInfo root = service.getRootInActiveWindow();
        if (root == null) return null;
        CharSequence pkg = root.getPackageName();
        root.recycle();
        return pkg == null ? null : pkg.toString();
    }

    @Override
    public void onCreate() {
        try {
            super.onCreate();
        } catch (Throwable t) {
            Log.e(TAG, "onCreate error safely absorbed", t);
        }
    }

    @Override
    protected void onServiceConnected() {
        try {
            super.onServiceConnected();
            instance = this;
            sendInternalEvent(
                    A11yControlProvider.ACTION_A11Y_STATE_CHANGED,
                    A11yControlProvider.EXTRA_CONNECTED,
                    true);
            // Zero-FGS background relay: never call startForegroundService() from an
            // accessibility bind. AccessibilityWsRelay connects off-main-thread after 1.5s.
            if (wsRelay == null) {
                wsRelay = new AccessibilityWsRelay(this);
            }
            wsRelay.startDelayed(1500L);
        } catch (Throwable t) {
            Log.e(TAG, "onServiceConnected error safely absorbed", t);
        }
    }

    @Override
    public boolean onUnbind(Intent intent) {
        try {
            cancelActiveGesture();
            AccessibilityWsRelay relay = wsRelay;
            wsRelay = null;
            if (relay != null) {
                relay.stop();
            }
            FloatingVoiceOrbOverlay overlay = voiceOverlay;
            voiceOverlay = null;
            if (overlay != null) {
                overlay.hideImmediateSafe();
            }
            instance = null;
            sendInternalEvent(
                    A11yControlProvider.ACTION_A11Y_STATE_CHANGED,
                    A11yControlProvider.EXTRA_CONNECTED,
                    false);
        } catch (Throwable t) {
            Log.e(TAG, "onUnbind error safely absorbed", t);
        }
        return false;
    }

    @Override
    public void onRebind(Intent intent) {
        try {
            super.onRebind(intent);
            instance = this;
            sendInternalEvent(
                    A11yControlProvider.ACTION_A11Y_STATE_CHANGED,
                    A11yControlProvider.EXTRA_CONNECTED,
                    true);
            if (wsRelay == null) {
                wsRelay = new AccessibilityWsRelay(this);
            }
            wsRelay.startDelayed(1500L);
        } catch (Throwable t) {
            Log.e(TAG, "onRebind error safely absorbed", t);
        }
    }

    private synchronized ExecutorService ensureScreenshotExecutor() {
        if (screenshotExecutor == null || screenshotExecutor.isShutdown()) {
            screenshotExecutor = Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "omni-a11y-screenshot");
                t.setDaemon(true);
                return t;
            });
        }
        return screenshotExecutor;
    }

    @Override
    public void onDestroy() {
        try {
            cancelActiveGesture();
            cancelPendingReturn();
            AccessibilityWsRelay relay = wsRelay;
            wsRelay = null;
            if (relay != null) {
                relay.stop();
            }
            ExecutorService exec = screenshotExecutor;
            screenshotExecutor = null;
            if (exec != null) {
                exec.shutdownNow();
            }
            ExecutorService overlayExec = overlayPlacementExecutor;
            overlayPlacementExecutor = null;
            if (overlayExec != null) {
                overlayExec.shutdownNow();
            }
            FloatingVoiceOrbOverlay overlay = voiceOverlay;
            voiceOverlay = null;
            if (overlay != null) {
                overlay.hideImmediateSafe();
            }
            instance = null;
            sendInternalEvent(
                    A11yControlProvider.ACTION_A11Y_STATE_CHANGED,
                    A11yControlProvider.EXTRA_CONNECTED,
                    false);
        } catch (Throwable t) {
            Log.e(TAG, "onDestroy cleanup error safely absorbed", t);
        }
        try {
            super.onDestroy();
        } catch (Throwable t) {
            Log.e(TAG, "super.onDestroy error safely absorbed", t);
        }
    }

    @Override
    public void onTrimMemory(int level) {
        try {
            super.onTrimMemory(level);
            if (level >= TRIM_MEMORY_MODERATE) {
                FloatingVoiceOrbOverlay overlay = voiceOverlay;
                if (overlay != null && !overlay.isVoiceModeShowing() && !overlay.isAttached()) {
                    voiceOverlay = null;
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "onTrimMemory safely absorbed", t);
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // On-demand tree reading; no event buffering required.
    }

    @Override
    public void onInterrupt() {
        try {
            cancelActiveGesture();
        } catch (Throwable t) {
            Log.e(TAG, "onInterrupt error safely absorbed", t);
        }
    }

    private List<AccessibilityNodeInfo> collectWindowRoots() {
        List<AccessibilityNodeInfo> appFocusedRoots = new ArrayList<>();
        List<AccessibilityNodeInfo> appRoots = new ArrayList<>();
        List<AccessibilityNodeInfo> otherRoots = new ArrayList<>();
        try {
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows != null && !windows.isEmpty()) {
                for (AccessibilityWindowInfo win : windows) {
                    if (win == null) continue;
                    int type = win.getType();
                    if (type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) continue;
                    AccessibilityNodeInfo root = win.getRoot();
                    if (root == null) continue;
                    if (isVoiceOverlayNode(root)) {
                        root.recycle();
                        continue;
                    }
                    if (type == AccessibilityWindowInfo.TYPE_APPLICATION) {
                        if (win.isActive() || win.isFocused()) {
                            appFocusedRoots.add(root);
                        } else {
                            appRoots.add(root);
                        }
                    } else {
                        otherRoots.add(root);
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "getWindows() fallback to active root", e);
        }
        List<AccessibilityNodeInfo> roots = new ArrayList<>(
                appFocusedRoots.size() + appRoots.size() + otherRoots.size());
        roots.addAll(appFocusedRoots);
        roots.addAll(appRoots);
        roots.addAll(otherRoots);
        if (roots.isEmpty()) {
            AccessibilityNodeInfo active = getRootInActiveWindow();
            if (active != null && !isVoiceOverlayNode(active)) {
                roots.add(active);
            } else if (active != null) {
                active.recycle();
            }
        }
        return roots;
    }

    public String uiTree() {
        List<AccessibilityNodeInfo> roots = collectWindowRoots();
        if (roots.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (AccessibilityNodeInfo root : roots) {
            append(root, sb, 0);
            root.recycle();
        }
        return sb.toString();
    }

    /**
     * Returns full physical display bounds (matching takeScreenshot() and dispatchGesture()),
     * avoiding the system-bar offset bug from getResources().getDisplayMetrics().
     */
    @SuppressWarnings("deprecation")
    public static int[] getRealDisplaySize(android.content.Context context) {
        try {
            android.view.WindowManager wm =
                    (android.view.WindowManager) context.getSystemService(WINDOW_SERVICE);
            if (wm != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Rect bounds = wm.getMaximumWindowMetrics().getBounds();
                    if (bounds.width() > 0 && bounds.height() > 0) {
                        return new int[]{bounds.width(), bounds.height()};
                    }
                } else {
                    DisplayMetrics dm = new DisplayMetrics();
                    Display display = wm.getDefaultDisplay();
                    if (display != null) {
                        display.getRealMetrics(dm);
                        if (dm.widthPixels > 0 && dm.heightPixels > 0) {
                            return new int[]{dm.widthPixels, dm.heightPixels};
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        DisplayMetrics fallback = context.getResources().getDisplayMetrics();
        return new int[]{Math.max(1, fallback.widthPixels), Math.max(1, fallback.heightPixels)};
    }

    public JSONArray uiNodes() {
        JSONArray nodes = new JSONArray();
        List<AccessibilityNodeInfo> roots = collectWindowRoots();
        if (roots.isEmpty()) return nodes;
        int[] realSize = getRealDisplaySize(this);
        int screenW = Math.max(1, realSize[0]);
        int screenH = Math.max(1, realSize[1]);
        for (AccessibilityNodeInfo root : roots) {
            collect(root, nodes, 0, screenW, screenH);
            root.recycle();
        }
        return nodes;
    }

    public JSONObject captureScreenshotJson() {
        JSONObject out = new JSONObject();
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                out.put("ok", false);
                out.put("status", 501);
                out.put("error", "Zero-ADB screenshot requires Android 11+ (API 30).");
                return out;
            }
            final CountDownLatch latch = new CountDownLatch(1);
                        final JSONObject holder = new JSONObject();
                        if (Looper.myLooper() == Looper.getMainLooper()) {
                            // Never block the accessibility/UI thread: takeScreenshot's callback is delivered
                            // on the main executor, so waiting here would deadlock until the timeout and
                            // can make Android flag the service as not responding.
                            out.put("ok", false);
                            out.put("status", 503);
                            out.put("error", "Screenshot busy on the main thread; retry.");
                            return out;
                        }
                        takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    ensureScreenshotExecutor(),
                    new TakeScreenshotCallback() {
                        @Override
                        public void onSuccess(ScreenshotResult result) {
                            HardwareBuffer hw = null;
                            Bitmap hwBmp = null;
                            Bitmap swBmp = null;
                            Bitmap scaled = null;
                            try {
                                hw = result.getHardwareBuffer();
                                ColorSpace cs = result.getColorSpace();
                                hwBmp = Bitmap.wrapHardwareBuffer(hw, cs);
                                if (hwBmp == null) {
                                    holder.put("ok", false);
                                    holder.put("error", "wrapHardwareBuffer returned null");
                                    return;
                                }
                                swBmp = hwBmp.copy(Bitmap.Config.ARGB_8888, false);
                                if (swBmp == null) {
                                    holder.put("ok", false);
                                    holder.put("error", "Unable to copy screenshot bitmap");
                                    return;
                                }
                                int w = swBmp.getWidth();
                                int h = swBmp.getHeight();
                                int maxDim = Math.max(w, h);
                                Bitmap target = swBmp;
                                if (maxDim > 1080) {
                                    float ratio = 1080f / maxDim;
                                    int nw = Math.max(1, Math.round(w * ratio));
                                    int nh = Math.max(1, Math.round(h * ratio));
                                    scaled = Bitmap.createScaledBitmap(swBmp, nw, nh, true);
                                    target = scaled;
                                }
                                ByteArrayOutputStream baos = new ByteArrayOutputStream(64 * 1024);
                                target.compress(Bitmap.CompressFormat.JPEG, 72, baos);
                                if (baos.size() > 260_000) {
                                    baos.reset();
                                    target.compress(Bitmap.CompressFormat.JPEG, 50, baos);
                                }
                                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                                holder.put("ok", true);
                                holder.put("mimeType", "image/jpeg");
                                holder.put("width", target.getWidth());
                                holder.put("height", target.getHeight());
                                holder.put("data", b64);
                            } catch (Exception e) {
                                try {
                                    holder.put("ok", false);
                                    holder.put("error", String.valueOf(e.getMessage()));
                                } catch (Exception ignored) {
                                }
                            } finally {
                                if (scaled != null && !scaled.isRecycled()) scaled.recycle();
                                if (swBmp != null && !swBmp.isRecycled()) swBmp.recycle();
                                if (hwBmp != null && !hwBmp.isRecycled()) hwBmp.recycle();
                                if (hw != null) hw.close();
                                latch.countDown();
                            }
                        }

                        @Override
                        public void onFailure(int errorCode) {
                            try {
                                holder.put("ok", false);
                                holder.put("error", "takeScreenshot failed with error code " + errorCode);
                            } catch (Exception ignored) {
                            } finally {
                                latch.countDown();
                            }
                        }
                    });
            if (!latch.await(8, TimeUnit.SECONDS)) {
                out.put("ok", false);
                out.put("status", 504);
                out.put("error", "Screenshot capture timed out.");
                return out;
            }
            return holder;
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    @SuppressWarnings("deprecation")
    public String wakeScreen() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm == null) return "no_power_manager";
            if (pm.isInteractive()) return "already_awake";
            PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                            | PowerManager.ACQUIRE_CAUSES_WAKEUP
                            | PowerManager.ON_AFTER_RELEASE,
                    "OmniDesk:ScreenWake");
            wl.setReferenceCounted(false);
            wl.acquire(2500L);
            return "woke";
        } catch (Exception e) {
            Log.w(TAG, "wakeScreen failed", e);
            return "wake_failed";
        }
    }

    private void ensureScreenAwake() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                wakeScreen();
                Thread.sleep(220);
            }
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } catch (Exception ignored) {
        }
    }

    private Rect boundsOf(AccessibilityNodeInfo node) {
        Rect r = new Rect();
        if (node != null) {
            node.getBoundsInScreen(r);
        }
        return r;
    }

    private static boolean isVoiceOverlayNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        CharSequence desc = node.getContentDescription();
        return desc != null && FloatingVoiceOrbOverlay.OVERLAY_TAG.equals(desc.toString());
    }

    private void append(AccessibilityNodeInfo node, StringBuilder sb, int depth) {
        if (node == null || depth > MAX_UI_DEPTH || isVoiceOverlayNode(node)) return;
        if (!node.isVisibleToUser()) return;
        Rect bounds = boundsOf(node);
        sb.append("node").append(depth)
                .append(" pkg=").append(node.getPackageName())
                .append(" cls=").append(node.getClassName())
                .append(" id=").append(node.getViewIdResourceName())
                .append(" text=").append(node.isPassword() ? "" : node.getText())
                .append(" desc=").append(node.getContentDescription())
                .append(" bounds=").append(bounds)
                .append(" clickable=").append(node.isClickable())
                .append(" focusable=").append(node.isFocusable())
                .append(" password=").append(node.isPassword())
                .append(" editable=").append(node.isEditable())
                .append(" longclickable=").append(node.isLongClickable())
                .append(" scrollable=").append(node.isScrollable())
                .append('\n');
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                append(child, sb, depth + 1);
                child.recycle();
            }
        }
    }

    private void collect(AccessibilityNodeInfo node, JSONArray nodes, int depth, int screenW, int screenH) {
        if (node == null || depth > MAX_UI_DEPTH || nodes.length() >= MAX_UI_NODES || isVoiceOverlayNode(node)) return;
        if (!node.isVisibleToUser()) return;
        Rect rawBounds = boundsOf(node);
        Rect clipped = new Rect(rawBounds);
        boolean onScreen = clipped.intersect(0, 0, screenW, screenH);
        boolean password = node.isPassword();
        String text = password ? "" : String.valueOf(node.getText() == null ? "" : node.getText());
        String desc = node.getContentDescription() == null ? "" : node.getContentDescription().toString();
        String viewId = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        boolean useful = onScreen && clipped.width() > 0 && clipped.height() > 0 && (
                text.length() > 0 || desc.length() > 0 || viewId.length() > 0
                        || node.isClickable() || node.isEditable() || node.isLongClickable());
        if (useful) {
            try {
                JSONObject item = new JSONObject();
                item.put("text", text);
                item.put("desc", desc);
                item.put("viewId", viewId);
                item.put("className", node.getClassName() == null ? "" : node.getClassName().toString());
                JSONObject box = new JSONObject();
                box.put("x", clipped.left);
                box.put("y", clipped.top);
                box.put("width", clipped.width());
                box.put("height", clipped.height());
                item.put("bounds", box);
                item.put("clickable", node.isClickable());
                item.put("longClickable", node.isLongClickable());
                item.put("editable", node.isEditable());
                item.put("scrollable", node.isScrollable());
                item.put("password", password);
                item.put("enabled", node.isEnabled());
                nodes.put(item);
            } catch (Exception ignored) {
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                collect(child, nodes, depth + 1, screenW, screenH);
                child.recycle();
            }
        }
    }

    public String nodeAction(String action, String name, String className, int x, int y, String text) {
        ensureScreenAwake();
        List<AccessibilityNodeInfo> roots = collectWindowRoots();
        if (roots.isEmpty()) return "no_window";
        List<AccessibilityNodeInfo> matches = new ArrayList<>();
        boolean ignoreBounds = (x <= 0 && y <= 0);
        for (AccessibilityNodeInfo root : roots) {
            findMatches(root, name, className, x, y, ignoreBounds, matches, 0);
            root.recycle();
        }
        if (matches.isEmpty()) {
            return "node_not_found";
        }
        AccessibilityNodeInfo target = pickBestMatch(matches, x, y, ignoreBounds);
        for (AccessibilityNodeInfo m : matches) {
            if (m != target) m.recycle();
        }
        try {
            Rect bounds = boundsOf(target);
            if ("set_value".equals(action)) {
                Bundle args = new Bundle();
                args.putCharSequence(
                        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                        text == null ? "" : text);
                boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                if (ok) return "typed";
                return type(text, false, false);
            }
            int[] realSize = getRealDisplaySize(this);
            float maxParentW = realSize[0] * 0.72f;
            float maxParentH = realSize[1] * 0.45f;
            if ("long_press".equals(action)) {
                if (target.isLongClickable() && target.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) {
                    return "long_clicked";
                }
                AccessibilityNodeInfo parent = target.getParent();
                for (int hop = 0; hop < 4 && parent != null; hop++) {
                    Rect pb = boundsOf(parent);
                    if (pb.width() > maxParentW || pb.height() > maxParentH) {
                        parent.recycle();
                        break;
                    }
                    if (parent.isLongClickable() && parent.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) {
                        parent.recycle();
                        return "long_clicked";
                    }
                    AccessibilityNodeInfo next = parent.getParent();
                    parent.recycle();
                    parent = next;
                }
                if (bounds.width() > 0 && bounds.height() > 0) {
                    return "touched".equals(longPress(bounds.exactCenterX(), bounds.exactCenterY()))
                            ? "long_clicked"
                            : "long_click_failed";
                }
                return "long_click_failed";
            }
            if ("click".equals(action)) {
                if (target.isClickable() && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return "clicked";
                }
                AccessibilityNodeInfo parent = target.getParent();
                for (int hop = 0; hop < 4 && parent != null; hop++) {
                    Rect pb = boundsOf(parent);
                    if (pb.width() > maxParentW || pb.height() > maxParentH) {
                        parent.recycle();
                        break;
                    }
                    if (parent.isClickable() && parent.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        parent.recycle();
                        return "clicked";
                    }
                    AccessibilityNodeInfo next = parent.getParent();
                    parent.recycle();
                    parent = next;
                }
                // Coordinate tap fallback for Compose/WebView/custom-drawn controls
                if (bounds.width() > 0 && bounds.height() > 0) {
                    return "touched".equals(tap(bounds.exactCenterX(), bounds.exactCenterY()))
                            ? "clicked"
                            : "click_failed";
                }
                return "click_failed";
            }
            return "unsupported_action";
        } finally {
            target.recycle();
        }
    }

    private AccessibilityNodeInfo pickBestMatch(
            List<AccessibilityNodeInfo> matches,
            int x,
            int y,
            boolean ignoreBounds) {
        if (matches.size() == 1 || ignoreBounds) {
            for (AccessibilityNodeInfo m : matches) {
                if (m.isVisibleToUser() && (m.isClickable() || m.isEditable())) return m;
            }
            return matches.get(0);
        }
        AccessibilityNodeInfo best = matches.get(0);
        long bestDist = Long.MAX_VALUE;
        for (AccessibilityNodeInfo m : matches) {
            Rect b = boundsOf(m);
            long dx = b.left - x;
            long dy = b.top - y;
            long dist = dx * dx + dy * dy;
            if (dist < bestDist) {
                bestDist = dist;
                best = m;
            }
        }
        return best;
    }

    private void findMatches(
            AccessibilityNodeInfo node,
            String name,
            String className,
            int x,
            int y,
            boolean ignoreBounds,
            List<AccessibilityNodeInfo> matches,
            int depth) {
        if (node == null || depth > MAX_UI_DEPTH || isVoiceOverlayNode(node)) return;
        String text = node.getText() == null ? "" : node.getText().toString();
        String desc = node.getContentDescription() == null ? "" : node.getContentDescription().toString();
        String viewId = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        String label = text.length() > 0 ? text : (desc.length() > 0 ? desc : viewId);
        String cls = node.getClassName() == null ? "" : node.getClassName().toString();
        Rect bounds = boundsOf(node);
        boolean nameMatches = name == null || name.length() == 0
                || name.equals(label)
                || name.equalsIgnoreCase(text)
                || name.equalsIgnoreCase(desc)
                || (node.isPassword() && "[password]".equals(name));
        boolean classMatches = className == null || className.length() == 0 || className.equals(cls);
        boolean boundsMatch = ignoreBounds
                || (Math.abs(bounds.left - x) <= 36 && Math.abs(bounds.top - y) <= 36);
        if (nameMatches && classMatches && boundsMatch) {
            matches.add(AccessibilityNodeInfo.obtain(node));
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                findMatches(child, name, className, x, y, ignoreBounds, matches, depth + 1);
                child.recycle();
            }
        }
    }

    /** Tap at display coordinates. Returns a short status string. */
    public String tap(float x, float y) {
        return gesture(x, y, x, y, 120L);
    }

    public String longPress(float x, float y) {
        return gesture(x, y, x, y, 700L);
    }

    public String swipe(float x1, float y1, float x2, float y2, int durationMs) {
        return gesture(x1, y1, x2, y2, Math.max(80L, Math.min(3000L, durationMs)));
    }

    public String scroll(String direction, float x, float y) {
        ensureScreenAwake();
        String dir = direction == null ? "down" : direction.trim().toLowerCase(Locale.ROOT);
        int[] realSize = getRealDisplaySize(this);
        float w = Math.max(1f, realSize[0]);
        float h = Math.max(1f, realSize[1]);
        float cx = x > 0 ? x : w * 0.5f;
        float cy = y > 0 ? y : h * 0.5f;

        // First try native Accessibility scroll on a matching scrollable container
        if ("down".equals(dir) || "up".equals(dir)) {
            int action = "down".equals(dir)
                    ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
            List<AccessibilityNodeInfo> roots = collectWindowRoots();
            for (AccessibilityNodeInfo root : roots) {
                boolean scrolled = tryScrollNode(root, action);
                root.recycle();
                if (scrolled) {
                    return "scrolled";
                }
            }
        }

        // Smooth swipe fallback
        switch (dir) {
            case "up":
                return swipe(cx, h * 0.30f, cx, h * 0.78f, 300);
            case "left":
                return swipe(w * 0.80f, cy, w * 0.20f, cy, 280);
            case "right":
                return swipe(w * 0.20f, cy, w * 0.80f, cy, 280);
            default:
                return swipe(cx, h * 0.76f, cx, h * 0.26f, 300);
        }
    }

    private boolean tryScrollNode(AccessibilityNodeInfo node, int action) {
        if (node == null || isVoiceOverlayNode(node)) return false;
        if (node.isVisibleToUser() && node.isScrollable()) {
            if (node.performAction(action)) return true;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean ok = tryScrollNode(child, action);
                child.recycle();
                if (ok) return true;
            }
        }
        return false;
    }

    private String gesture(float startX, float startY, float endX, float endY, long durationMs) {
        ensureScreenAwake();
        int[] realSize = getRealDisplaySize(this);
        float maxX = Math.max(1f, realSize[0] - 1f);
        float maxY = Math.max(1f, realSize[1] - 1f);
        float sx = Math.max(0f, Math.min(maxX, startX));
        float sy = Math.max(0f, Math.min(maxY, startY));
        float ex = Math.max(0f, Math.min(maxX, endX));
        float ey = Math.max(0f, Math.min(maxY, endY));

        final CountDownLatch done = new CountDownLatch(1);
        final boolean[] result = {false};
        activeGestureCancelled = false;
        activeGestureLatch = done;

        final Handler handler = new Handler(Looper.getMainLooper());
        Path path = new Path();
        path.moveTo(sx, sy);
        path.lineTo(ex, ey);
        GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(path, 0L, durationMs);
        GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(stroke)
                .build();

        FloatingVoiceOrbOverlay activeOverlay = voiceOverlay;
        if (activeOverlay != null && activeOverlay.isAttached()) {
            activeOverlay.floatToEmptyArea(
                    cachedObstacleRects,
                    (sx + ex) * 0.5f,
                    (sy + ey) * 0.5f,
                    true);
        }
        setOverlayPassThrough(true);
        try {
            boolean started = dispatchGesture(gesture, new GestureResultCallback() {
                @Override
                public void onCompleted(GestureDescription gesture) {
                    result[0] = true;
                    done.countDown();
                }

                @Override
                public void onCancelled(GestureDescription gesture) {
                    done.countDown();
                }
            }, handler);
            if (!started) return "gesture_not_started";
            if (!done.await(Math.max(4000L, durationMs + 2500L), TimeUnit.MILLISECONDS)) {
                return "gesture_timeout";
            }
            if (activeGestureCancelled) return "gesture_cancelled";
            return result[0] ? "touched" : "gesture_cancelled";
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "gesture_interrupted";
        } catch (Exception e) {
            Log.w(TAG, "gesture launch failed", e);
            return "gesture_unavailable";
        } finally {
            activeGestureLatch = null;
            setOverlayPassThrough(false);
        }
    }

    public String type(String text) {
        return type(text, false, false);
    }

    /** Type into focused input, or first visible editable field; supports append & IME Enter. */
    public String type(String text, boolean pressEnter, boolean append) {
        ensureScreenAwake();
        AccessibilityNodeInfo input = findActiveOrEditableInput();
        if (input == null) {
            return "no_input_field";
        }
        try {
            String payload = text == null ? "" : text;
            if (payload.isEmpty() && pressEnter) {
                return sendImeEnter(input) ? "typed" : "ime_enter_failed";
            }
            input.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            input.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            input.refresh();

            String finalValue = payload;
            if (append) {
                CharSequence existing = input.getText();
                if (existing != null && existing.length() > 0 && !input.isPassword()) {
                    finalValue = existing.toString() + payload;
                }
            }

            Bundle args = new Bundle();
            args.putCharSequence(
                    AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                    finalValue);
            boolean setOk = input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
            input.refresh();
            CharSequence after = input.getText();
            boolean verified = setOk && (finalValue.isEmpty() || (after != null && after.toString().contains(payload)));

            if (!verified) {
                // Clipboard fallback preserving the user's previous clipboard contents
                ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (clipboard != null) {
                    ClipData previous = null;
                    try {
                        previous = clipboard.getPrimaryClip();
                    } catch (Exception ignored) {
                    }
                    clipboard.setPrimaryClip(ClipData.newPlainText("OmniDesk", finalValue));
                    boolean pastedOk = input.performAction(AccessibilityNodeInfo.ACTION_PASTE);
                    input.refresh();
                    CharSequence pasted = input.getText();
                    verified = pastedOk && (finalValue.isEmpty() || (pasted != null && pasted.toString().contains(payload)));
                    if (previous != null) {
                        final ClipData restore = previous;
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            try {
                                clipboard.setPrimaryClip(restore);
                            } catch (Exception ignored) {
                            }
                        }, 300L);
                    }
                }
            }
            if (pressEnter) {
                sendImeEnter(input);
            }
            return (verified || setOk) ? "typed" : "set_text_failed";
        } finally {
            input.recycle();
        }
    }

    private boolean sendImeEnter(AccessibilityNodeInfo input) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && input != null) {
            return input.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
        }
        return false;
    }

    private AccessibilityNodeInfo findActiveOrEditableInput() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root != null) {
            AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            if (focused != null && !isVoiceOverlayNode(focused) && focused.isVisibleToUser()) {
                root.recycle();
                return focused;
            }
            if (focused != null) focused.recycle();
            root.recycle();
        }
        List<AccessibilityNodeInfo> roots = collectWindowRoots();
        for (AccessibilityNodeInfo r : roots) {
            AccessibilityNodeInfo editable = findEditableNode(r, 0);
            if (editable != null) {
                if (editable != r) r.recycle();
                for (AccessibilityNodeInfo other : roots) {
                    if (other != r) other.recycle();
                }
                return editable;
            }
            r.recycle();
        }
        return null;
    }

    private AccessibilityNodeInfo findEditableNode(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > MAX_UI_DEPTH || isVoiceOverlayNode(node)) return null;
        if (node.isVisibleToUser()) {
            String cls = node.getClassName() == null ? "" : node.getClassName().toString();
            if (node.isEditable()
                    || (node.isFocusable() && (cls.contains("EditText")
                            || "android.widget.AutoCompleteTextView".equals(cls)
                            || "android.widget.MultiAutoCompleteTextView".equals(cls)))) {
                return AccessibilityNodeInfo.obtain(node);
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                AccessibilityNodeInfo found = findEditableNode(child, depth + 1);
                child.recycle();
                if (found != null) return found;
            }
        }
        return null;
    }

    /** System navigation, power, media, and input keys via accessibility & Android system APIs. */
    public String globalKey(String key) {
        String k = key == null ? "" : key.trim().toUpperCase(Locale.ROOT).replace("KEYCODE_", "");
        if (!"LOCK_SCREEN".equals(k) && !"WAKEUP".equals(k)) {
            ensureScreenAwake();
        }
        switch (k) {
            case "HOME":
                return performGlobalAction(GLOBAL_ACTION_HOME) ? "key_sent" : "key_failed";
            case "BACK":
                return performGlobalAction(GLOBAL_ACTION_BACK) ? "key_sent" : "key_failed";
            case "RECENTS":
            case "APP_SWITCH":
                return performGlobalAction(GLOBAL_ACTION_RECENTS) ? "key_sent" : "key_failed";
            case "NOTIFICATIONS":
                return performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS) ? "key_sent" : "key_failed";
            case "QUICK_SETTINGS":
                return performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS) ? "key_sent" : "key_failed";
            case "POWER_DIALOG":
                return performGlobalAction(GLOBAL_ACTION_POWER_DIALOG) ? "key_sent" : "key_failed";
            case "LOCK_SCREEN":
                return performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN) ? "key_sent" : "key_failed";
            case "TAKE_SCREENSHOT":
                return performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT) ? "key_sent" : "key_failed";
            case "WAKEUP": {
                String woke = wakeScreen();
                return ("woke".equals(woke) || "already_awake".equals(woke)) ? "key_sent" : "key_failed";
            }
            case "ENTER": {
                AccessibilityNodeInfo input = findActiveOrEditableInput();
                if (input == null) return "no_input_field";
                try {
                    return sendImeEnter(input) ? "key_sent" : "key_failed";
                } finally {
                    input.recycle();
                }
            }
            case "DEL":
            case "BACKSPACE": {
                AccessibilityNodeInfo input = findActiveOrEditableInput();
                if (input == null) return "no_input_field";
                try {
                    CharSequence cur = input.getText();
                    if (cur == null || cur.length() == 0) return "key_sent";
                    Bundle args = new Bundle();
                    args.putCharSequence(
                            AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                            cur.subSequence(0, cur.length() - 1));
                    return input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                            ? "key_sent"
                            : "key_failed";
                } finally {
                    input.recycle();
                }
            }
            case "VOLUME_UP":
            case "VOLUME_DOWN": {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return "key_failed";
                int dir = "VOLUME_UP".equals(k)
                        ? AudioManager.ADJUST_RAISE
                        : AudioManager.ADJUST_LOWER;
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir, AudioManager.FLAG_SHOW_UI);
                return "key_sent";
            }
            case "VOLUME_MUTE":
            case "MUTE": {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return "key_failed";
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_TOGGLE_MUTE, AudioManager.FLAG_SHOW_UI);
                return "key_sent";
            }
            case "MEDIA_PLAY_PAUSE":
            case "PLAY_PAUSE":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
            case "MEDIA_PLAY":
            case "PLAY":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PLAY);
            case "MEDIA_PAUSE":
            case "PAUSE":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PAUSE);
            case "MEDIA_NEXT":
            case "NEXT":
            case "MEDIA_NEXT_TRACK":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_NEXT);
            case "MEDIA_PREVIOUS":
            case "PREVIOUS":
            case "PREV":
            case "MEDIA_PREV_TRACK":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PREVIOUS);
            case "MEDIA_STOP":
            case "STOP_MEDIA":
                return dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_STOP);
            default:
                return "unsupported_key";
        }
    }

    private String dispatchMediaKey(int keyCode) {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return "key_failed";
        long now = SystemClock.uptimeMillis();
        am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0));
        am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0));
        return "key_sent";
    }

    public JSONArray listInstalledApps() {
        JSONArray out = new JSONArray();
        try {
            PackageManager pm = getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(q, 0);
            for (ResolveInfo info : resolved) {
                if (info == null || info.activityInfo == null) continue;
                String pkg = info.activityInfo.packageName;
                CharSequence labelCs = info.loadLabel(pm);
                String label = labelCs == null ? pkg : labelCs.toString();
                JSONObject item = new JSONObject();
                item.put("label", label);
                item.put("packageName", pkg);
                out.put(item);
            }
        } catch (Exception e) {
            Log.w(TAG, "listInstalledApps failed", e);
        }
        return out;
    }

    /** Launch an app by package name or friendly app label, with foreground verification. */
    public String launch(String packageOrLabel) {
        if (packageOrLabel == null || packageOrLabel.trim().isEmpty()) return "empty_package";
        ensureScreenAwake();
        String query = packageOrLabel.trim();
        try {
            PackageManager pm = getPackageManager();
            Intent launchIntent = pm.getLaunchIntentForPackage(query);
            String resolvedPkg = launchIntent != null ? query : null;

            if (launchIntent == null) {
                String lower = query.toLowerCase(Locale.ROOT);
                Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> apps = pm.queryIntentActivities(q, 0);
                String exactPkg = null;
                String prefixPkg = null;
                String containsPkg = null;
                for (ResolveInfo info : apps) {
                    if (info == null || info.activityInfo == null) continue;
                    String pkg = info.activityInfo.packageName;
                    String label = String.valueOf(info.loadLabel(pm)).trim().toLowerCase(Locale.ROOT);
                    if (label.equals(lower) || pkg.equalsIgnoreCase(lower)) {
                        exactPkg = pkg;
                        break;
                    }
                    if (prefixPkg == null && label.startsWith(lower)) prefixPkg = pkg;
                    if (containsPkg == null && label.contains(lower)) containsPkg = pkg;
                }
                resolvedPkg = exactPkg != null ? exactPkg : (prefixPkg != null ? prefixPkg : containsPkg);
                if (resolvedPkg != null) {
                    launchIntent = pm.getLaunchIntentForPackage(resolvedPkg);
                }
            }

            if (launchIntent == null) {
                return "package_missing";
            }
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            startActivity(launchIntent);

            // Verify foreground transition (catches silent Android 10+ BAL drops)
            long deadline = System.currentTimeMillis() + 900L;
            while (System.currentTimeMillis() < deadline) {
                String fg = activePackage();
                if (fg != null && fg.equalsIgnoreCase(resolvedPkg)) {
                    return "launched";
                }
                try {
                    Thread.sleep(150L);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            return "launched_unconfirmed";
        } catch (Exception e) {
            return "launch_failed: " + e.getMessage();
        }
    }

    public String resolveHomeLauncherPackage() {
        try {
            PackageManager pm = getPackageManager();
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo info = pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY);
            if (info != null && info.activityInfo != null) {
                String pkg = info.activityInfo.packageName;
                if (pkg != null && !pkg.isEmpty() && !"android".equals(pkg)) {
                    return pkg;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "resolveHomeLauncherPackage failed", e);
        }
        return null;
    }

    public JSONArray listInstalledBrowsers() {
        JSONArray out = new JSONArray();
        try {
            PackageManager pm = getPackageManager();
            Intent q = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
                    .addCategory(Intent.CATEGORY_BROWSABLE);
            List<ResolveInfo> resolved = pm.queryIntentActivities(q, PackageManager.MATCH_ALL);
            Set<String> seen = new HashSet<>();
            String selfPkg = getPackageName();
            for (ResolveInfo info : resolved) {
                if (info == null || info.activityInfo == null) continue;
                String pkg = info.activityInfo.packageName;
                if (pkg == null || pkg.isEmpty()) continue;
                if ("android".equals(pkg)
                        || "com.android.internal.app".equals(pkg)
                        || pkg.equals(selfPkg)) {
                    continue;
                }
                if (!seen.add(pkg)) continue;
                CharSequence labelCs = info.loadLabel(pm);
                String label = labelCs == null ? pkg : labelCs.toString().trim();
                if (label.isEmpty()) label = pkg;
                JSONObject item = new JSONObject();
                item.put("label", label);
                item.put("packageName", pkg);
                out.put(item);
            }
        } catch (Exception e) {
            Log.w(TAG, "listInstalledBrowsers failed", e);
        }
        return out;
    }

    private boolean canHandleWebIntent(String pkg) {
        if (pkg == null || pkg.isEmpty()) return false;
        try {
            Intent test = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
                    .setPackage(pkg);
            return getPackageManager().resolveActivity(test, 0) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private String resolveBrowserPackage(String hint) {
        if (hint == null) return null;
        String clean = hint.trim().toLowerCase(Locale.ROOT);
        if (clean.isEmpty() || "default".equals(clean)) return null;
        String normalized = clean.replace('_', ' ').replace('-', ' ').replaceAll("\\s+", " ").trim();
        String[] candidates = null;
        switch (normalized) {
            case "brave beta":
                candidates = new String[]{
                        "com.brave.browser_beta",
                        "com.brave.browser",
                        "com.brave.browser_nightly"
                };
                break;
            case "brave nightly":
                candidates = new String[]{
                        "com.brave.browser_nightly",
                        "com.brave.browser_beta",
                        "com.brave.browser"
                };
                break;
            case "brave":
                candidates = new String[]{
                        "com.brave.browser",
                        "com.brave.browser_beta",
                        "com.brave.browser_nightly"
                };
                break;
            case "chrome beta":
                candidates = new String[]{
                        "com.chrome.beta",
                        "com.android.chrome",
                        "com.chrome.dev",
                        "com.chrome.canary"
                };
                break;
            case "chrome":
            case "google chrome":
                candidates = new String[]{
                        "com.android.chrome",
                        "com.chrome.beta",
                        "com.chrome.dev",
                        "com.chrome.canary"
                };
                break;
            case "firefox beta":
                candidates = new String[]{
                        "org.mozilla.firefox_beta",
                        "org.mozilla.firefox"
                };
                break;
            case "firefox":
            case "mozilla firefox":
                candidates = new String[]{
                        "org.mozilla.firefox",
                        "org.mozilla.firefox_beta",
                        "org.mozilla.fenix"
                };
                break;
            case "edge beta":
            case "microsoft edge beta":
                candidates = new String[]{
                        "com.microsoft.emmx.beta",
                        "com.microsoft.emmx"
                };
                break;
            case "edge":
            case "microsoft edge":
                candidates = new String[]{
                        "com.microsoft.emmx",
                        "com.microsoft.emmx.beta",
                        "com.microsoft.emmx.canary"
                };
                break;
            case "opera":
                candidates = new String[]{
                        "com.opera.browser",
                        "com.opera.mini.native",
                        "com.opera.gx"
                };
                break;
            case "samsung":
            case "samsung internet":
                candidates = new String[]{
                        "com.sec.android.app.sbrowser",
                        "com.sec.android.app.sbrowser.beta"
                };
                break;
            case "duckduckgo":
                candidates = new String[]{"com.duckduckgo.mobile.android"};
                break;
            case "vivaldi":
                candidates = new String[]{
                        "com.vivaldi.browser",
                        "com.vivaldi.browser.snapshot"
                };
                break;
            default:
                break;
        }
        if (candidates != null) {
            for (String candidate : candidates) {
                if (canHandleWebIntent(candidate)) {
                    return candidate;
                }
            }
        }
        if (clean.contains(".") && canHandleWebIntent(hint.trim())) {
            return hint.trim();
        }
        try {
            JSONArray browsers = listInstalledBrowsers();
            String prefixPkg = null;
            String containsPkg = null;
            for (int i = 0; i < browsers.length(); i++) {
                JSONObject item = browsers.optJSONObject(i);
                if (item == null) continue;
                String pkg = item.optString("packageName", "");
                String labelRaw = item.optString("label", "").trim().toLowerCase(Locale.ROOT);
                String labelNorm = labelRaw.replace('_', ' ').replace('-', ' ').replaceAll("\\s+", " ").trim();
                if (labelRaw.equals(clean) || labelNorm.equals(normalized) || pkg.equalsIgnoreCase(clean)) {
                    return pkg;
                }
                if (prefixPkg == null && (labelNorm.startsWith(normalized) || labelRaw.startsWith(clean))) {
                    prefixPkg = pkg;
                }
                if (containsPkg == null && (labelNorm.contains(normalized) || labelRaw.contains(clean))) {
                    containsPkg = pkg;
                }
            }
            if (prefixPkg != null) return prefixPkg;
            if (containsPkg != null) return containsPkg;

            PackageManager pm = getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(q, 0);
            for (ResolveInfo info : apps) {
                if (info == null || info.activityInfo == null) continue;
                String pkg = info.activityInfo.packageName;
                String labelRaw = String.valueOf(info.loadLabel(pm)).trim().toLowerCase(Locale.ROOT);
                String labelNorm = labelRaw.replace('_', ' ').replace('-', ' ').replaceAll("\\s+", " ").trim();
                if (labelRaw.equals(clean) || labelNorm.equals(normalized)) return pkg;
                if (prefixPkg == null && (labelNorm.startsWith(normalized) || labelRaw.startsWith(clean))) {
                    prefixPkg = pkg;
                }
                if (containsPkg == null && (labelNorm.contains(normalized) || labelRaw.contains(clean))) {
                    containsPkg = pkg;
                }
            }
            return prefixPkg != null ? prefixPkg : containsPkg;
        } catch (Exception ignored) {
            return null;
        }
    }

    public String openUrl(String rawUrl) {
        return openUrl(rawUrl, null);
    }

    public String openUrl(String rawUrl, String browserHint) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return "empty_url";
        ensureScreenAwake();
        String url = rawUrl.trim();
        String lower = url.toLowerCase(Locale.ROOT);
        try {
            Intent intent;
            boolean isWebUrl = false;
            if (lower.startsWith("settings:")) {
                String page = lower.substring("settings:".length()).trim();
                switch (page) {
                    case "wifi":
                        intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
                        break;
                    case "bluetooth":
                        intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                        break;
                    case "accessibility":
                        intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                        break;
                    case "display":
                        intent = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
                        break;
                    case "sound":
                        intent = new Intent(Settings.ACTION_SOUND_SETTINGS);
                        break;
                    case "apps":
                        intent = new Intent(Settings.ACTION_APPLICATION_SETTINGS);
                        break;
                    default:
                        intent = new Intent(Settings.ACTION_SETTINGS);
                        break;
                }
            } else if (lower.startsWith("http://") || lower.startsWith("https://")) {
                intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                isWebUrl = true;
            } else if (lower.startsWith("tel:") || lower.startsWith("mailto:")
                    || lower.startsWith("geo:")) {
                intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            } else {
                return "unsupported_url_scheme";
            }

            String usedBrowserPkg = null;
            if (isWebUrl && browserHint != null && !browserHint.trim().isEmpty()) {
                String resolvedPkg = resolveBrowserPackage(browserHint);
                if (resolvedPkg != null && !resolvedPkg.isEmpty()) {
                    intent.setPackage(resolvedPkg);
                    if (getPackageManager().resolveActivity(intent, 0) != null) {
                        usedBrowserPkg = resolvedPkg;
                    } else {
                        intent.setPackage(null);
                    }
                }
            }

            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return usedBrowserPkg != null ? "opened_in:" + usedBrowserPkg : "opened";
        } catch (Exception e) {
            return "open_failed: " + e.getMessage();
        }
    }

    public String readClipboard() {
        final CountDownLatch latch = new CountDownLatch(1);
        final String[] holder = {""};
        Handler h = new Handler(Looper.getMainLooper());
        Runnable task = () -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null
                        && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
                    if (cs != null) holder[0] = cs.toString();
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run();
        } else {
            h.post(task);
            try {
                latch.await(1500, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        return holder[0];
    }

    public boolean writeClipboard(String text) {
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicBoolean ok = new AtomicBoolean(false);
        Handler h = new Handler(Looper.getMainLooper());
        Runnable task = () -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("OmniDesk", text == null ? "" : text));
                    ok.set(true);
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run();
        } else {
            h.post(task);
            try {
                latch.await(1500, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        return ok.get();
    }
}
