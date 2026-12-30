package io.github.kisara115522.diverelay;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.PathInterpolator;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;

/**
 * Ultra-compact single-row system-wide floating Micro-Capsule rendered over other
 * Android apps during active tasks or Live Voice conversations.
 *
 * - Razor-slim 36dp height showing live real-time activity + kinetic voice/pulse orb.
 * - Smoothly glides (ValueAnimator) into empty screen areas discovered from the
 *   active Accessibility tree and automatically dodges incoming AI tap/swipe targets.
 * - Fully draggable anywhere by finger with subtle magnetic edge snapping.
 */
public final class FloatingVoiceOrbOverlay {
    private static final String TAG = "OmniVoiceOverlay";
    static final String OVERLAY_TAG = "omnidesk_voice_overlay";

    public interface Callbacks {
        void onOpenApp();
        void onToggleAiMute();
        void onStopSession(boolean hardStop);
    }

    private final Context context;
    private final WindowManager windowManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final PathInterpolator glideInterpolator = new PathInterpolator(0.22f, 1f, 0.36f, 1f);

    private LinearLayout rootPill;
    private GradientDrawable pillBg;
    private VoiceOrbBarsView orbView;
    private TextView tickerLabel;
    private ActionIconButton muteButton;
    private ActionIconButton stopButton;
    private WindowManager.LayoutParams layoutParams;
    private ValueAnimator glideAnimator;

    private Callbacks callbacks;
    private volatile boolean attached;
    private boolean hasUserPosition;
    private int savedX;
    private int savedY;

    private String currentTarget = "phone";
    private String currentModel = "";
    private String currentCaption = "Listening…";
    private boolean currentConnecting;
    private boolean currentAiMuted;
    private boolean currentExecMode;
    private boolean currentRunning;
    private float currentUserLevel;
    private float currentAiLevel;
    private Runnable autoHideRunnable;

    public FloatingVoiceOrbOverlay(Context context) {
        this.context = context;
        this.windowManager = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
    }

    public void showExecution(
            final Callbacks nextCallbacks,
            final String target,
            final String caption,
            final boolean running) {
        showExecution(nextCallbacks, target, caption, running, null);
    }

    public void showExecution(
            final Callbacks nextCallbacks,
            final String target,
            final String caption,
            final boolean running,
            final String model) {
        mainHandler.post(() -> {
            if (autoHideRunnable != null) {
                mainHandler.removeCallbacks(autoHideRunnable);
                autoHideRunnable = null;
            }
            this.currentExecMode = true;
            this.currentRunning = running;
            if (model != null && !model.trim().isEmpty()) {
                this.currentModel = model.trim();
            }
            showOnMain(nextCallbacks, target, caption, false, currentAiMuted);
            if (!running) {
                autoHideRunnable = () -> {
                    autoHideRunnable = null;
                    if (currentExecMode && !currentRunning) {
                        hideOnMain();
                    }
                };
                mainHandler.postDelayed(autoHideRunnable, 2000L);
            }
        });
    }

    public void setActiveModel(final String model) {
        if (model == null || model.trim().isEmpty()) return;
        mainHandler.post(() -> {
            this.currentModel = model.trim();
            if (attached) renderState();
        });
    }

    public void appendActivity(final String caption, final boolean running) {
        if (caption == null || caption.trim().isEmpty()) return;
        mainHandler.post(() -> {
            this.currentCaption = caption.trim();
            this.currentRunning = running;
            if (attached) renderState();
        });
    }

    public boolean isVoiceModeShowing() {
        return attached && !currentExecMode;
    }

    public boolean isAttached() {
        return attached;
    }

    /**
     * Smoothly glides the micro-capsule into the emptiest screen perimeter zone,
     * dodging any active gesture focus point `(focusX, focusY)` and avoiding
     * dense UI element rectangles collected from the active Accessibility tree.
     */
    public void floatToEmptyArea(
            final List<Rect> obstacles,
            final float focusX,
            final float focusY,
            final boolean hasFocus) {
        mainHandler.post(() -> floatToEmptyAreaOnMain(obstacles, focusX, focusY, hasFocus));
    }

    private void floatToEmptyAreaOnMain(
            List<Rect> obstacles,
            float focusX,
            float focusY,
            boolean hasFocus) {
        if (!attached || rootPill == null || layoutParams == null || windowManager == null) return;

        DisplayMetrics dm = context.getResources().getDisplayMetrics();
        int screenW = Math.max(1, dm.widthPixels);
        int screenH = Math.max(1, dm.heightPixels);
        int pillW = rootPill.getWidth() > dp(60) ? rootPill.getWidth() : dp(188);
        int pillH = rootPill.getHeight() > dp(24) ? rootPill.getHeight() : dp(36);

        int marginX = dp(10);
        int topY = dp(44);
        int bottomY = Math.max(topY, screenH - pillH - dp(72));
        int midY = Math.round((topY + bottomY) * 0.48f);
        int leftX = marginX;
        int rightX = Math.max(leftX, screenW - pillW - marginX);
        float clearance = dp(116);

        // If user manually placed the capsule, keep it there unless a live AI gesture lands near it
        if (hasUserPosition) {
            if (!hasFocus) return;
            float distToCur = distancePointToRect(focusX, focusY, layoutParams.x, layoutParams.y, pillW, pillH);
            if (distToCur >= clearance) return;
        }

        int[][] candidates = new int[][]{
                {rightX, topY},
                {leftX, topY},
                {rightX, midY},
                {leftX, midY},
                {rightX, bottomY},
                {leftX, bottomY}
        };

        float pillArea = Math.max(1f, pillW * pillH);
        float diag = (float) Math.hypot(screenW, screenH);
        int bestX = layoutParams.x;
        int bestY = layoutParams.y;
        float bestScore = Float.MAX_VALUE;

        for (int i = 0; i < candidates.length; i++) {
            int cx = candidates[i][0];
            int cy = candidates[i][1];
            float score = i * 12f;

            if (obstacles != null) {
                float overlap = 0f;
                for (Rect obs : obstacles) {
                    if (obs == null) continue;
                    int ox1 = Math.max(cx, obs.left);
                    int oy1 = Math.max(cy, obs.top);
                    int ox2 = Math.min(cx + pillW, obs.right);
                    int oy2 = Math.min(cy + pillH, obs.bottom);
                    if (ox2 > ox1 && oy2 > oy1) {
                        overlap += (ox2 - ox1) * (oy2 - oy1);
                    }
                }
                score += Math.min(3f, overlap / pillArea) * 1000f;
            }

            if (hasFocus) {
                float dist = distancePointToRect(focusX, focusY, cx, cy, pillW, pillH);
                if (dist < clearance) {
                    float prox = (clearance - dist) / clearance;
                    score += 2400f * prox * prox + 600f;
                } else {
                    score += Math.max(0f, 80f - (dist / diag) * 80f);
                }
            }

            // Gentle stability bias to avoid unnecessary hopping
            float moveDist = (float) Math.hypot(cx - layoutParams.x, cy - layoutParams.y);
            score += (moveDist / diag) * 65f;

            if (score < bestScore) {
                bestScore = score;
                bestX = cx;
                bestY = cy;
            }
        }

        if (Math.abs(bestX - layoutParams.x) > dp(4) || Math.abs(bestY - layoutParams.y) > dp(4)) {
            glideToPositionOnMain(bestX, bestY);
        }
    }

    private void glideToPositionOnMain(final int targetX, final int targetY) {
        if (!attached || rootPill == null || layoutParams == null || windowManager == null) return;
        if (glideAnimator != null) {
            glideAnimator.cancel();
            glideAnimator = null;
        }
        final int startX = layoutParams.x;
        final int startY = layoutParams.y;
        final int dx = targetX - startX;
        final int dy = targetY - startY;
        if (Math.hypot(dx, dy) <= dp(2)) return;

        glideAnimator = ValueAnimator.ofFloat(0f, 1f);
        glideAnimator.setDuration(300L);
        glideAnimator.setInterpolator(glideInterpolator);
        glideAnimator.addUpdateListener(anim -> {
            if (!attached || rootPill == null || layoutParams == null || windowManager == null) {
                anim.cancel();
                return;
            }
            float t = (float) anim.getAnimatedValue();
            layoutParams.x = Math.round(startX + dx * t);
            layoutParams.y = Math.round(startY + dy * t);
            savedX = layoutParams.x;
            savedY = layoutParams.y;
            try {
                windowManager.updateViewLayout(rootPill, layoutParams);
            } catch (Exception ignored) {
                anim.cancel();
            }
        });
        glideAnimator.start();
    }

    private static float distancePointToRect(float px, float py, int rx, int ry, int rw, int rh) {
        float dx = Math.max(rx - px, Math.max(0f, px - (rx + rw)));
        float dy = Math.max(ry - py, Math.max(0f, py - (ry + rh)));
        return (float) Math.hypot(dx, dy);
    }

    /**
     * Temporarily makes the overlay ignore touch events during automated gestures
     * so taps landing behind the floating capsule hit the underlying app cleanly.
     */
    public void setPassThrough(final boolean enabled) {
        if (!attached) return;
        final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
        Runnable task = () -> {
            try {
                if (attached && rootPill != null && layoutParams != null && windowManager != null) {
                    if (enabled) {
                        layoutParams.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                    } else {
                        layoutParams.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                    }
                    windowManager.updateViewLayout(rootPill, layoutParams);
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run();
        } else {
            mainHandler.post(task);
            try {
                latch.await(150, java.util.concurrent.TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
    }

    public void show(
            final Callbacks nextCallbacks,
            final String target,
            final String caption,
            final boolean connecting,
            final boolean aiMuted) {
        mainHandler.post(() -> {
            if (autoHideRunnable != null) {
                mainHandler.removeCallbacks(autoHideRunnable);
                autoHideRunnable = null;
            }
            this.currentExecMode = false;
            this.currentRunning = false;
            showOnMain(nextCallbacks, target, caption, connecting, aiMuted);
        });
    }

    public void updateCaptionAndTarget(final String target, final String caption) {
        mainHandler.post(() -> {
            this.currentTarget = "pc".equalsIgnoreCase(target) ? "pc" : "phone";
            if (caption != null && !caption.trim().isEmpty()) {
                this.currentCaption = caption.trim();
            }
            if (attached) {
                renderState();
            }
        });
    }

    public void updateState(
            final String target,
            final String caption,
            final boolean connecting,
            final boolean aiMuted) {
        mainHandler.post(() -> {
            applyStateValues(target, caption, connecting, aiMuted);
            if (attached) {
                renderState();
            }
        });
    }

    public void updateLevels(final float userLevel, final float aiLevel, final boolean aiMuted) {
        mainHandler.post(() -> {
            currentUserLevel = clamp01(userLevel);
            currentAiLevel = clamp01(aiLevel);
            if (currentAiMuted != aiMuted) {
                currentAiMuted = aiMuted;
                if (muteButton != null) {
                    muteButton.setMuted(aiMuted);
                }
            }
            if (attached && orbView != null) {
                orbView.setLevels(currentUserLevel, currentAiLevel, currentAiMuted, currentConnecting);
            }
        });
    }

    public void replaceCallbacks(Callbacks nextCallbacks) {
        if (nextCallbacks != null) {
            this.callbacks = nextCallbacks;
        }
    }

    public void hide() {
        mainHandler.post(this::hideOnMain);
    }

    public void hideImmediateSafe() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            hideOnMain();
        } else {
            mainHandler.post(this::hideOnMain);
        }
    }

    private void showOnMain(
            Callbacks nextCallbacks,
            String target,
            String caption,
            boolean connecting,
            boolean aiMuted) {
        if (windowManager == null) return;
        this.callbacks = nextCallbacks;
        applyStateValues(target, caption, connecting, aiMuted);
        if (!attached) {
            ensureViews();
            DisplayMetrics dm = context.getResources().getDisplayMetrics();
            if (!hasUserPosition) {
                // Default to uncluttered top-right safe area
                savedX = Math.max(dp(10), dm.widthPixels - dp(196) - dp(10));
                savedY = dp(44);
            }
            layoutParams = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT);
            layoutParams.gravity = Gravity.TOP | Gravity.START;
            layoutParams.x = savedX;
            layoutParams.y = savedY;
            try {
                windowManager.addView(rootPill, layoutParams);
                attached = true;
            } catch (Exception e) {
                Log.w(TAG, "Failed to attach floating micro-capsule overlay", e);
                attached = false;
                return;
            }
        }
        renderState();
    }

    private void hideOnMain() {
        if (autoHideRunnable != null) {
            mainHandler.removeCallbacks(autoHideRunnable);
            autoHideRunnable = null;
        }
        if (glideAnimator != null) {
            glideAnimator.cancel();
            glideAnimator = null;
        }
        currentExecMode = false;
        currentRunning = false;
        if (!attached || rootPill == null || windowManager == null) {
            attached = false;
            return;
        }
        try {
            windowManager.removeViewImmediate(rootPill);
        } catch (Exception e) {
            try {
                windowManager.removeView(rootPill);
            } catch (Exception ignored) {
            }
        }
        attached = false;
    }

    private void applyStateValues(String target, String caption, boolean connecting, boolean aiMuted) {
        this.currentTarget = "pc".equalsIgnoreCase(target) ? "pc" : "phone";
        this.currentConnecting = connecting;
        this.currentAiMuted = aiMuted;
        if (caption != null && !caption.trim().isEmpty()) {
            this.currentCaption = caption.trim();
        } else if (connecting) {
            this.currentCaption = "Connecting…";
        } else {
            this.currentCaption = "Listening…";
        }
    }

    private void ensureViews() {
        if (rootPill != null) return;

        // Ultra-compact single-row 36dp micro-capsule
        rootPill = new LinearLayout(context);
        rootPill.setOrientation(LinearLayout.HORIZONTAL);
        rootPill.setGravity(Gravity.CENTER_VERTICAL);
        rootPill.setPadding(dp(7), dp(5), dp(6), dp(5));
        rootPill.setElevation(dp(10));
        rootPill.setContentDescription(OVERLAY_TAG);
        rootPill.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);

        pillBg = new GradientDrawable();
        pillBg.setCornerRadius(dp(999));
        pillBg.setColor(0xF0111317);
        pillBg.setStroke(Math.max(2, dp(1)), 0x44FFFFFF);
        rootPill.setBackground(pillBg);

        orbView = new VoiceOrbBarsView(context);
        LinearLayout.LayoutParams orbLp = new LinearLayout.LayoutParams(dp(24), dp(24));
        orbLp.rightMargin = dp(7);
        rootPill.addView(orbView, orbLp);

        tickerLabel = new TextView(context);
        tickerLabel.setTextSize(11.5f);
        tickerLabel.setTextColor(0xFFF4F4F5);
        tickerLabel.setSingleLine(true);
        tickerLabel.setEllipsize(TextUtils.TruncateAt.END);
        tickerLabel.setMaxWidth(dp(124));
        LinearLayout.LayoutParams tickerLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        tickerLp.rightMargin = dp(7);
        rootPill.addView(tickerLabel, tickerLp);

        // Mute / Unmute AI voice button (shown only during live voice sessions)
        muteButton = new ActionIconButton(context, ActionIconButton.KIND_MUTE);
        LinearLayout.LayoutParams muteLp = new LinearLayout.LayoutParams(dp(24), dp(24));
        muteLp.rightMargin = dp(4);
        muteButton.setOnClickListener(v -> {
            currentAiMuted = !currentAiMuted;
            muteButton.setMuted(currentAiMuted);
            if (orbView != null) {
                orbView.setLevels(currentUserLevel, currentAiLevel, currentAiMuted, currentConnecting);
            }
            Callbacks cb = callbacks;
            if (cb != null) cb.onToggleAiMute();
        });
        rootPill.addView(muteButton, muteLp);

        // Stop button: short tap aborts active task/voice; long press triggers full Hard Stop
        stopButton = new ActionIconButton(context, ActionIconButton.KIND_STOP);
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(dp(24), dp(24));
        stopButton.setOnClickListener(v -> {
            hideOnMain();
            Callbacks cb = callbacks;
            if (cb != null) cb.onStopSession(false);
        });
        stopButton.setOnLongClickListener(v -> {
            hideOnMain();
            Callbacks cb = callbacks;
            if (cb != null) cb.onStopSession(true);
            return true;
        });
        rootPill.addView(stopButton, stopLp);

        // Drag or tap body to smoothly reposition or open OmniDesk Phone
        View.OnTouchListener dragOrOpenListener = new DragOrTapListener(() -> {
            Callbacks cb = callbacks;
            if (cb != null) cb.onOpenApp();
        });
        orbView.setOnTouchListener(dragOrOpenListener);
        tickerLabel.setOnTouchListener(dragOrOpenListener);
        rootPill.setOnTouchListener(dragOrOpenListener);
    }

    private void renderState() {
        if (rootPill == null) return;
        boolean phoneTarget = "phone".equals(currentTarget);
        pillBg.setStroke(
                Math.max(2, dp(1)),
                (currentExecMode && currentRunning) || !currentExecMode
                        ? (phoneTarget ? 0x7714B8A6 : 0x7738BDF8)
                        : 0x38E4E4E7);

        String displayText = currentCaption != null && !currentCaption.trim().isEmpty()
                ? currentCaption.trim()
                : (currentConnecting ? "Connecting…" : "Listening…");
        tickerLabel.setText(displayText);

        orbView.setTargetPhone(phoneTarget);
        float execPulse = (currentExecMode && currentRunning) ? 0.65f : 0f;
        orbView.setLevels(
                currentExecMode ? execPulse : currentUserLevel,
                currentExecMode ? execPulse * 0.4f : currentAiLevel,
                currentAiMuted,
                currentConnecting);
        muteButton.setVisibility(currentExecMode ? View.GONE : View.VISIBLE);
        muteButton.setMuted(currentAiMuted);
    }

    private int dp(int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    private static float clamp01(float v) {
        if (Float.isNaN(v) || v < 0f) return 0f;
        return Math.min(1f, v);
    }

    private final class DragOrTapListener implements View.OnTouchListener {
        private final Runnable onTap;
        private float downRawX;
        private float downRawY;
        private int startX;
        private int startY;
        private boolean moved;

        DragOrTapListener(Runnable onTap) {
            this.onTap = onTap;
        }

        @Override
        public boolean onTouch(View v, MotionEvent event) {
            if (layoutParams == null || !attached) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (glideAnimator != null) {
                        glideAnimator.cancel();
                        glideAnimator = null;
                    }
                    moved = false;
                    downRawX = event.getRawX();
                    downRawY = event.getRawY();
                    startX = layoutParams.x;
                    startY = layoutParams.y;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - downRawX;
                    float dy = event.getRawY() - downRawY;
                    if (Math.hypot(dx, dy) > dp(6)) {
                        moved = true;
                    }
                    if (moved) {
                        DisplayMetrics dm = context.getResources().getDisplayMetrics();
                        int pillW = Math.max(rootPill.getWidth(), dp(120));
                        int pillH = Math.max(rootPill.getHeight(), dp(36));
                        int maxX = Math.max(dp(8), dm.widthPixels - pillW - dp(8));
                        int maxY = Math.max(dp(32), dm.heightPixels - pillH - dp(24));
                        layoutParams.x = Math.max(dp(8), Math.min(maxX, Math.round(startX + dx)));
                        layoutParams.y = Math.max(dp(32), Math.min(maxY, Math.round(startY + dy)));
                        savedX = layoutParams.x;
                        savedY = layoutParams.y;
                        hasUserPosition = true;
                        try {
                            windowManager.updateViewLayout(rootPill, layoutParams);
                        } catch (Exception ignored) {
                        }
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    if (!moved && onTap != null) {
                        onTap.run();
                    } else if (moved) {
                        // Subtle magnetic edge snap when dropped near a screen border
                        DisplayMetrics dm = context.getResources().getDisplayMetrics();
                        int pillW = Math.max(rootPill.getWidth(), dp(120));
                        int pillH = Math.max(rootPill.getHeight(), dp(36));
                        int minX = dp(10);
                        int maxX = Math.max(minX, dm.widthPixels - pillW - dp(10));
                        int minY = dp(40);
                        int maxY = Math.max(minY, dm.heightPixels - pillH - dp(48));
                        int snapX = layoutParams.x;
                        int snapY = layoutParams.y;
                        int threshold = dp(24);
                        if (Math.abs(snapX - minX) <= threshold) snapX = minX;
                        else if (Math.abs(snapX - maxX) <= threshold) snapX = maxX;
                        if (Math.abs(snapY - minY) <= threshold) snapY = minY;
                        else if (Math.abs(snapY - maxY) <= threshold) snapY = maxY;
                        if (snapX != layoutParams.x || snapY != layoutParams.y) {
                            glideToPositionOnMain(snapX, snapY);
                        }
                    }
                    return true;
                default:
                    return true;
            }
        }
    }

    /** Ultra-compact 24dp circular Voice Orb with live reactive audio bars. */
    private final class VoiceOrbBarsView extends View {
        private final Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint userBarPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint aiBarPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF barRect = new RectF();

        private boolean phoneTarget = true;
        private float userLevel;
        private float aiLevel;
        private boolean aiMuted;
        private boolean connecting;

        VoiceOrbBarsView(Context ctx) {
            super(ctx);
            ringPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setStrokeWidth(Math.max(1.8f, dp(1.2f)));
            userBarPaint.setColor(0xFF5EEAD4);
            aiBarPaint.setColor(0xFFFCD34D);
        }

        private float dp(float v) {
            return v * getResources().getDisplayMetrics().density;
        }

        void setTargetPhone(boolean isPhone) {
            if (phoneTarget != isPhone) {
                phoneTarget = isPhone;
                invalidate();
            }
        }

        void setLevels(float user, float ai, boolean muted, boolean isConnecting) {
            this.userLevel = user;
            this.aiLevel = ai;
            this.aiMuted = muted;
            this.connecting = isConnecting;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float radius = Math.min(w, h) / 2f - dp(1f);

            bgPaint.setColor(phoneTarget ? 0xFF042F2E : 0xFF18181B);
            canvas.drawCircle(cx, cy, radius, bgPaint);

            float energy = Math.max(userLevel, aiMuted ? 0f : aiLevel);
            int ringAlpha = Math.min(255, Math.round(135 + energy * 120));
            if (connecting) {
                ringPaint.setColor(Color.argb(ringAlpha, 251, 191, 36));
            } else if (phoneTarget) {
                ringPaint.setColor(Color.argb(ringAlpha, 45, 212, 191));
            } else {
                ringPaint.setColor(Color.argb(ringAlpha, 56, 189, 248));
            }
            canvas.drawCircle(cx, cy, radius, ringPaint);

            // 3 crisp micro equalizer bars
            float barW = dp(2.4f);
            float gap = dp(2f);
            float totalW = barW * 3f + gap * 2f;
            float startX = cx - totalW / 2f;
            float maxBarH = h * 0.50f;
            float minBarH = h * 0.18f;

            float b1 = minBarH + (maxBarH - minBarH) * Math.min(1f, 0.22f + userLevel * 0.95f);
            float b2 = minBarH + (maxBarH - minBarH) * Math.min(1f, 0.36f + Math.max(userLevel, aiMuted ? 0f : aiLevel) * 1.05f);
            float effectiveAi = aiMuted ? 0f : aiLevel;
            float b3 = minBarH + (maxBarH - minBarH) * Math.min(1f, (aiMuted ? 0.08f : 0.24f) + effectiveAi * 0.95f);

            aiBarPaint.setColor(aiMuted ? 0xFF71717A : 0xFFFCD34D);
            float[] heights = new float[]{b1, b2, b3};
            for (int i = 0; i < 3; i++) {
                float left = startX + i * (barW + gap);
                float bh = heights[i];
                barRect.set(left, cy - bh / 2f, left + barW, cy + bh / 2f);
                canvas.drawRoundRect(barRect, barW / 2f, barW / 2f, i < 2 ? userBarPaint : aiBarPaint);
            }
        }
    }

    /** Crisp 24dp circular micro button for Mute AI and Stop. */
    private final class ActionIconButton extends View {
        static final int KIND_MUTE = 1;
        static final int KIND_STOP = 2;

        private final int kind;
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private boolean muted;

        ActionIconButton(Context ctx, int kind) {
            super(ctx);
            this.kind = kind;
            setClickable(true);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);
            strokePaint.setStrokeWidth(Math.max(1.8f, dp(1.5f)));
        }

        private float dp(float v) {
            return v * getResources().getDisplayMetrics().density;
        }

        void setMuted(boolean isMuted) {
            if (this.muted != isMuted) {
                this.muted = isMuted;
                invalidate();
            }
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float r = Math.min(w, h) / 2f;

            if (kind == KIND_STOP) {
                fillPaint.setColor(0x40F43F5E);
                canvas.drawCircle(cx, cy, r, fillPaint);
                strokePaint.setColor(0xFFFDA4AF);
                float arm = dp(3.8f);
                canvas.drawLine(cx - arm, cy - arm, cx + arm, cy + arm, strokePaint);
                canvas.drawLine(cx + arm, cy - arm, cx - arm, cy + arm, strokePaint);
                return;
            }

            fillPaint.setColor(muted ? 0x33F59E0B : 0x1FFFFFFF);
            canvas.drawCircle(cx, cy, r, fillPaint);
            strokePaint.setColor(muted ? 0xFFFBBF24 : 0xFFE4E4E7);

            float sx = cx - dp(3.6f);
            canvas.drawRect(sx - dp(1.2f), cy - dp(1.8f), sx + dp(1.0f), cy + dp(1.8f), strokePaint);
            canvas.drawLine(sx + dp(1.0f), cy - dp(1.8f), sx + dp(3.8f), cy - dp(4f), strokePaint);
            canvas.drawLine(sx + dp(3.8f), cy - dp(4f), sx + dp(3.8f), cy + dp(4f), strokePaint);
            canvas.drawLine(sx + dp(3.8f), cy + dp(4f), sx + dp(1.0f), cy + dp(1.8f), strokePaint);

            if (muted) {
                canvas.drawLine(cx + dp(1.8f), cy - dp(2.4f), cx + dp(5.2f), cy + dp(2.4f), strokePaint);
                canvas.drawLine(cx + dp(5.2f), cy - dp(2.4f), cx + dp(1.8f), cy + dp(2.4f), strokePaint);
            } else {
                RectF arc = new RectF(cx + dp(0.4f), cy - dp(3.4f), cx + dp(5.2f), cy + dp(3.4f));
                canvas.drawArc(arc, -48f, 96f, false, strokePaint);
            }
        }
    }
}
