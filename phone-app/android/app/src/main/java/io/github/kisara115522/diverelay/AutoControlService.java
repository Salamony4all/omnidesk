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

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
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
    private FloatingVoiceOrbOverlay voiceOverlay;

    public static AutoControlService get() {
        return instance;
    }

    public static boolean isEnabled() {
        return instance != null;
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
        if (voiceOverlay != null) {
            voiceOverlay.hide();
            voiceOverlay = null;
        }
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

    public JSONArray uiNodes() {
        JSONArray nodes = new JSONArray();
        AccessibilityNodeInfo root = rootNode();
        if (root == null) return nodes;
        collect(root, nodes, 0);
        root.recycle();
        return nodes;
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

    private static boolean isVoiceOverlayNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        CharSequence desc = node.getContentDescription();
        return desc != null && FloatingVoiceOrbOverlay.OVERLAY_TAG.equals(desc.toString());
    }

    private void append(AccessibilityNodeInfo node, StringBuilder sb, int depth) {
        if (node == null || depth > 24 || isVoiceOverlayNode(node)) return;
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

    private void collect(AccessibilityNodeInfo node, JSONArray nodes, int depth) {
        if (node == null || depth > 24 || nodes.length() >= 200 || isVoiceOverlayNode(node)) return;
        Rect bounds = boundsOf(node);
        boolean password = node.isPassword();
        String text = password ? "" : String.valueOf(node.getText() == null ? "" : node.getText());
        String desc = node.getContentDescription() == null ? "" : node.getContentDescription().toString();
        String viewId = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        boolean useful = bounds.width() > 0 && bounds.height() > 0 && (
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
                box.put("x", bounds.left);
                box.put("y", bounds.top);
                box.put("width", bounds.width());
                box.put("height", bounds.height());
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
                collect(child, nodes, depth + 1);
                child.recycle();
            }
        }
    }

    public String nodeAction(String action, String name, String className, int x, int y, String text) {
        AccessibilityNodeInfo root = rootNode();
        if (root == null) return "no_window";
        List<AccessibilityNodeInfo> matches = new ArrayList<AccessibilityNodeInfo>();
        findMatches(root, name, className, x, y, matches);
        root.recycle();
        if (matches.size() != 1) {
            for (AccessibilityNodeInfo match : matches) match.recycle();
            return "match_not_unique";
        }
        AccessibilityNodeInfo target = matches.get(0);
        try {
            if ("set_value".equals(action)) {
                Bundle args = new Bundle();
                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text == null ? "" : text);
                boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                return ok ? "typed" : "set_text_failed";
            }
            if ("long_press".equals(action)) {
                boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK);
                return ok ? "long_clicked" : "long_click_failed";
            }
            if ("click".equals(action)) {
                boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                return ok ? "clicked" : "click_failed";
            }
            return "unsupported_action";
        } finally {
            target.recycle();
        }
    }

    private void findMatches(
            AccessibilityNodeInfo node,
            String name,
            String className,
            int x,
            int y,
            List<AccessibilityNodeInfo> matches
    ) {
        if (node == null) return;
        String text = node.getText() == null ? "" : node.getText().toString();
        String desc = node.getContentDescription() == null ? "" : node.getContentDescription().toString();
        String viewId = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        String label = text.length() > 0 ? text : (desc.length() > 0 ? desc : viewId);
        String cls = node.getClassName() == null ? "" : node.getClassName().toString();
        Rect bounds = boundsOf(node);
        boolean nameMatches = name == null || name.length() == 0 || name.equals(label)
                || (node.isPassword() && "[password]".equals(name));
        boolean classMatches = className == null || className.length() == 0 || className.equals(cls);
        boolean boundsMatch = Math.abs(bounds.left - x) <= 24 && Math.abs(bounds.top - y) <= 24;
        if (nameMatches && classMatches && boundsMatch) {
            matches.add(AccessibilityNodeInfo.obtain(node));
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                findMatches(child, name, className, x, y, matches);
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
        try {
            input.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            input.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            input.refresh();

            // Prefer direct ACTION_SET_TEXT with the proper Android constant (doesn't clobber clipboard)
            Bundle args = new Bundle();
            args.putCharSequence(
                    AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                    text == null ? "" : text
            );
            boolean setOk = input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
            input.refresh();
            CharSequence after = input.getText();
            if (setOk && (text == null || text.isEmpty() || (after != null && after.toString().contains(text)))) {
                return "typed";
            }

            // Clipboard fallback for apps that reject ACTION_SET_TEXT
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("OmniDesk", text == null ? "" : text));
                boolean pastedOk = input.performAction(AccessibilityNodeInfo.ACTION_PASTE);
                input.refresh();
                CharSequence pasted = input.getText();
                if (pastedOk || (pasted != null && text != null && pasted.toString().contains(text))) {
                    return "typed";
                }
            }
            return setOk ? "typed" : "set_text_failed";
        } finally {
            if (input != root) {
                input.recycle();
            }
            root.recycle();
        }
    }

    private AccessibilityNodeInfo findEntry(AccessibilityNodeInfo node) {
        if (node == null) return null;
        String cls = node.getClassName() == null ? "" : node.getClassName().toString();
        if (node.isFocusable() && ("android.widget.EditText".equals(cls)
                || "android.widget.AutoCompleteTextView".equals(cls)
                || "android.widget.MultiAutoCompleteTextView".equals(cls))) {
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

    /** System navigation keys via accessibility global actions (HOME, BACK, RECENTS, NOTIFICATIONS). */
    public String globalKey(String key) {
        String k = key == null ? "" : key.trim().toUpperCase(java.util.Locale.ROOT).replace("KEYCODE_", "");
        int action;
        switch (k) {
            case "HOME":
                action = GLOBAL_ACTION_HOME;
                break;
            case "BACK":
                action = GLOBAL_ACTION_BACK;
                break;
            case "RECENTS":
            case "APP_SWITCH":
                action = GLOBAL_ACTION_RECENTS;
                break;
            case "NOTIFICATIONS":
                action = GLOBAL_ACTION_NOTIFICATIONS;
                break;
            default:
                return "unsupported_key";
        }
        return performGlobalAction(action) ? "key_sent" : "key_failed";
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