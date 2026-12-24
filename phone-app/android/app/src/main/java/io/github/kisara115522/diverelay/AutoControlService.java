package io.github.kisara115522.diverelay;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.os.Bundle;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.lang.reflect.Method;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Phone-side actuator for the no-ADB bridge.
 *
 * The user enables this as an accessibility service once (Settings > Accessibility).
 * The bridge service asks it to tap/type/launch; it never needs USB debugging or
 * wireless debugging.
 */
public class AutoControlService extends AccessibilityService {
    private static AutoControlService instance;

    public static AutoControlService get() {
        return instance;
    }

    public static boolean isEnabled() {
        return instance != null;
    }

    public static String activePackage() {
        AutoControlService service = instance;
        if (service == null) return null;
        AccessibilityNodeInfo root = service.rootNode();
        if (root == null) return null;
        CharSequence pkg = root.getPackageName();
        root.recycle();
        return pkg == null ? null : pkg.toString();
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onDestroy() {
        instance = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // The bridge reads the current tree on demand; no event buffering is needed.
    }

    @Override
    public void onInterrupt() {
    }

    public String uiTree() {
        AccessibilityNodeInfo root = rootNode();
        if (root == null) return "";
        StringBuilder sb = new StringBuilder();
        append(root, sb, 0);
        root.recycle();
        return sb.toString();
    }

    private AccessibilityNodeInfo rootNode() {
        try {
            Method m = AccessibilityService.class.getMethod("getRootInActiveWindow");
            return (AccessibilityNodeInfo) m.invoke(this);
        } catch (Exception e) {
            Log.w("AutoControl", "root unavailable", e);
            return null;
        }
    }

    private Rect boundsOf(AccessibilityNodeInfo node) {
        try {
            Rect r = (Rect) node.getClass().getMethod("getBoundsInScreen").invoke(node);
            if (r.width() > 0 || r.height() > 0) return r;
        } catch (Exception ignored) {
        }
        try {
            Rect r = (Rect) node.getClass().getMethod("getBoundsInWindow").invoke(node);
            if (r.width() > 0 || r.height() > 0) return r;
        } catch (Exception ignored) {
        }
        try {
            Rect r = new Rect();
            Method m = node.getClass().getMethod("getBounds", Rect.class);
            m.invoke(node, r);
            if (r.width() > 0 || r.height() > 0) return r;
        } catch (Exception ignored) {
        }
        try {
            Method m = node.getClass().getMethod("getBounds");
            Rect r = (Rect) m.invoke(node);
            if (r.width() > 0 || r.height() > 0) return r;
        } catch (Exception ignored) {
        }
        return new Rect();
    }

    private void append(AccessibilityNodeInfo node, StringBuilder sb, int depth) {
        if (node == null || depth > 24) return;
        Rect bounds = boundsOf(node);
        sb.append("node").append(depth)
                .append(" pkg=").append(node.getPackageName())
                .append(" cls=").append(node.getClassName())
                .append(" id=").append(node.getViewIdResourceName())
                .append(" text=").append(node.getText())
                .append(" desc=").append(node.getContentDescription())
                .append(" bounds=").append(bounds)
                .append(" clickable=").append(node.isClickable())
                .append(" focusable=").append(node.isFocusable())
                .append('\n');
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                append(child, sb, depth + 1);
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

    private String gesture(float startX, float startY, float endX, float endY, long durationMs) {
        final CountDownLatch done = new CountDownLatch(1);
        final boolean[] result = {false};
        final Handler handler = new Handler(Looper.getMainLooper());
        Path path = new Path();
        path.moveTo(startX, startY);
        path.lineTo(endX, endY);
        GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(path, 0L, durationMs);
        GestureDescription gesture;
        try {
            GestureDescription.Builder builder = new GestureDescription.Builder();
            Method add = builder.getClass().getMethod("addStroke", GestureDescription.StrokeDescription.class);
            add.invoke(builder, stroke);
            gesture = builder.build();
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
        } catch (Exception e) {
            Log.w("AutoControl", "gesture launch failed", e);
            return "gesture_unavailable";
        }
        try {
            if (!done.await(4, TimeUnit.SECONDS)) return "gesture_timeout";
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "gesture_interrupted";
        }
        return result[0] ? "touched" : "gesture_cancelled";
    }

    /** Type into the first entry/focusable text field found in the active window. */
    public String type(String text) {
        AccessibilityNodeInfo root = rootNode();
        if (root == null) return "no_window";
        AccessibilityNodeInfo input = findEntry(root);
        if (input == null) {
            root.recycle();
            return "no_input_field";
        }
        Bundle args = new Bundle();
        args.putCharSequence("android.view.accessibility.AccessibilityNodeInfo.EXTRACT_TEXT", text);
        input.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        input.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        input.refresh();

        Bundle clear = new Bundle();
        clear.putCharSequence("android.view.accessibility.AccessibilityNodeInfo.EXTRACT_TEXT", "");
        input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clear);
        input.refresh();

        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null) {
            clipboard.setPrimaryClip(ClipData.newPlainText("OmniDesk", text));
            input.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            input.refresh();
            CharSequence pasted = input.getText();
            if (pasted != null && pasted.toString().contains(text)) return "typed";
        }

        boolean ok = input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        input.refresh();
        CharSequence after = input.getText();
        input.recycle();
        root.recycle();
        if (ok && after != null && after.toString().contains(text)) return "typed";
        return ok ? "typed" : "set_text_failed";
    }

    private AccessibilityNodeInfo findEntry(AccessibilityNodeInfo node) {
        if (node == null) return null;
        String cls = node.getClassName() == null ? "" : node.getClassName().toString();
        if (node.isFocusable() && ("android.widget.EditText".equals(cls)
                || "android.widget.AutoCompleteTextView".equals(cls)
                || "android.widget.EditText".equals(cls))) {
            return node;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                AccessibilityNodeInfo found = findEntry(child);
                if (found != null) return found;
                child.recycle();
            }
        }
        return null;
    }

    /** Launch an app by package name. */
    public String launch(String packageName) {
        if (packageName == null || packageName.isEmpty()) return "empty_package";
        try {
            android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_MAIN)
                    .addCategory(android.content.Intent.CATEGORY_LAUNCHER)
                    .setPackage(packageName)
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return "launched";
        } catch (Exception e) {
            return "launch_failed: " + e.getMessage();
        }
    }
}