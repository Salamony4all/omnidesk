package io.github.kisara115522.diverelay;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Typeface;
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
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * System-wide floating Voice Orb capsule rendered over other Android apps while
 * OmniDesk Phone is minimized during an active live conversation — mirroring
 * the PC Minimized Floating Capsule.
 *
 * Uses TYPE_ACCESSIBILITY_OVERLAY via AutoControlService so zero extra
 * "Display over other apps" permissions are required, and stays completely
 * non-focusable and hidden from accessibility tree scans so phone automation
 * never interacts with its own orb.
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

    private LinearLayout rootPill;
    private GradientDrawable pillBg;
    private VoiceOrbBarsView orbView;
    private TextView targetLabel;
    private TextView captionLabel;
    private ActionIconButton muteButton;
    private ActionIconButton stopButton;
    private WindowManager.LayoutParams layoutParams;

    private Callbacks callbacks;
    private boolean attached;
    private boolean hasUserPosition;
    private int savedX;
    private int savedY;

    private String currentTarget = "phone";
    private String currentCaption = "Listening · Phone";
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
        mainHandler.post(() -> {
            if (autoHideRunnable != null) {
                mainHandler.removeCallbacks(autoHideRunnable);
                autoHideRunnable = null;
            }
            this.currentExecMode = true;
            this.currentRunning = running;
            showOnMain(nextCallbacks, target, caption, false, currentAiMuted);
            if (!running) {
                autoHideRunnable = () -> {
                    autoHideRunnable = null;
                    if (currentExecMode && !currentRunning) {
                        hideOnMain();
                    }
                };
                mainHandler.postDelayed(autoHideRunnable, 2500L);
            }
        });
    }

    public boolean isVoiceModeShowing() {
        return attached && !currentExecMode;
    }

    public boolean isAttached() {
        return attached;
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
                savedX = dp(12);
                savedY = Math.max(dp(48), Math.round(dm.heightPixels * 0.12f));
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
                Log.w(TAG, "Failed to attach floating voice orb overlay", e);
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
            this.currentCaption = "Connecting voice…";
        } else {
            this.currentCaption = "Listening · " + ("phone".equals(currentTarget) ? "Phone" : "PC");
        }
    }

    private void ensureViews() {
        if (rootPill != null) return;

        rootPill = new LinearLayout(context);
        rootPill.setOrientation(LinearLayout.HORIZONTAL);
        rootPill.setGravity(Gravity.CENTER_VERTICAL);
        rootPill.setPadding(dp(7), dp(6), dp(8), dp(6));
        rootPill.setElevation(dp(10));
        rootPill.setContentDescription(OVERLAY_TAG);
        rootPill.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);

        pillBg = new GradientDrawable();
        pillBg.setCornerRadius(dp(999));
        pillBg.setColor(0xEB0E1116);
        pillBg.setStroke(Math.max(2, dp(1)), 0x7714B8A6);
        rootPill.setBackground(pillBg);

        // 1. Reactive dual-level voice orb emblem (User teal + AI amber)
        orbView = new VoiceOrbBarsView(context);
        LinearLayout.LayoutParams orbLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        orbLp.rightMargin = dp(8);
        rootPill.addView(orbView, orbLp);

        // 2. Compact live target + status caption column
        LinearLayout textCol = new LinearLayout(context);
        textCol.setOrientation(LinearLayout.VERTICAL);
        textCol.setGravity(Gravity.CENTER_VERTICAL);

        targetLabel = new TextView(context);
        targetLabel.setTextSize(10f);
        targetLabel.setTypeface(Typeface.DEFAULT_BOLD);
        targetLabel.setSingleLine(true);
        targetLabel.setLetterSpacing(0.04f);
        targetLabel.setTextColor(0xFF2DD4BF);
        textCol.addView(targetLabel);

        captionLabel = new TextView(context);
        captionLabel.setTextSize(11.5f);
        captionLabel.setTextColor(0xFFF4F4F5);
        captionLabel.setSingleLine(true);
        captionLabel.setEllipsize(TextUtils.TruncateAt.END);
        captionLabel.setMaxWidth(dp(146));
        textCol.addView(captionLabel);

        LinearLayout.LayoutParams colLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        colLp.rightMargin = dp(8);
        rootPill.addView(textCol, colLp);

        // Drag or tap the orb/caption body to move or jump straight back into OmniDesk
        View.OnTouchListener dragOrOpenListener = new DragOrTapListener(() -> {
            Callbacks cb = callbacks;
            if (cb != null) cb.onOpenApp();
        });
        orbView.setOnTouchListener(dragOrOpenListener);
        textCol.setOnTouchListener(dragOrOpenListener);
        rootPill.setOnTouchListener(dragOrOpenListener);

        // 3. Mute / Unmute AI voice button
        muteButton = new ActionIconButton(context, ActionIconButton.KIND_MUTE);
        LinearLayout.LayoutParams muteLp = new LinearLayout.LayoutParams(dp(34), dp(34));
        muteLp.rightMargin = dp(6);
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

        // 4. Stop button: short tap aborts active task/voice; long press triggers full Hard Stop
        stopButton = new ActionIconButton(context, ActionIconButton.KIND_STOP);
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(dp(34), dp(34));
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
    }

    private void renderState() {
        if (rootPill == null) return;
        boolean phoneTarget = "phone".equals(currentTarget);
        pillBg.setStroke(Math.max(2, dp(1)), phoneTarget ? 0x8814B8A6 : 0x55E4E4E7);
        if (currentExecMode) {
            targetLabel.setText(currentRunning
                    ? (phoneTarget ? "EXEC · PHONE" : "EXEC · PC")
                    : (phoneTarget ? "DONE · PHONE" : "DONE · PC"));
            targetLabel.setTextColor(currentRunning
                    ? (phoneTarget ? 0xFF2DD4BF : 0xFF60A5FA)
                    : 0xFFA1A1AA);
        } else {
            targetLabel.setText(currentConnecting
                    ? "CONNECTING"
                    : (phoneTarget ? "LIVE · PHONE" : "LIVE · PC"));
            targetLabel.setTextColor(currentConnecting
                    ? 0xFFFBBF24
                    : (phoneTarget ? 0xFF2DD4BF : 0xFFE4E4E7));
        }
        captionLabel.setText(currentCaption);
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
                        int maxW = Math.max(0, dm.widthPixels - Math.max(rootPill.getWidth(), dp(120)));
                        int maxH = Math.max(dp(48), dm.heightPixels - Math.max(rootPill.getHeight(), dp(56)) - dp(24));
                        layoutParams.x = Math.max(dp(6), Math.min(maxW - dp(6), Math.round(startX + dx)));
                        layoutParams.y = Math.max(dp(32), Math.min(maxH, Math.round(startY + dy)));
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
                    }
                    return true;
                default:
                    return true;
            }
        }
    }

    /** Custom circular Voice Orb with live reactive User (teal) & AI (amber) level bars. */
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
            ringPaint.setStrokeWidth(Math.max(2f, dp(1.5f)));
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
            float radius = Math.min(w, h) / 2f - dp(1.5f);

            bgPaint.setColor(phoneTarget ? 0xFF042F2E : 0xFF18181B);
            canvas.drawCircle(cx, cy, radius, bgPaint);

            float energy = Math.max(userLevel, aiMuted ? 0f : aiLevel);
            int ringAlpha = Math.min(255, Math.round(135 + energy * 120));
            if (connecting) {
                ringPaint.setColor(Color.argb(ringAlpha, 251, 191, 36));
            } else if (phoneTarget) {
                ringPaint.setColor(Color.argb(ringAlpha, 45, 212, 191));
            } else {
                ringPaint.setColor(Color.argb(ringAlpha, 228, 228, 231));
            }
            canvas.drawCircle(cx, cy, radius, ringPaint);

            // Draw 4 centered rounded audio bars: [userInner, userOuter, aiInner, aiOuter]
            float barW = dp(3.2f);
            float gap = dp(2.4f);
            float totalW = barW * 4f + gap * 3f;
            float startX = cx - totalW / 2f;
            float maxBarH = h * 0.48f;
            float minBarH = h * 0.16f;

            float u1 = minBarH + (maxBarH - minBarH) * Math.min(1f, 0.20f + userLevel * 0.95f);
            float u2 = minBarH + (maxBarH - minBarH) * Math.min(1f, 0.34f + userLevel * 1.15f);
            float effectiveAi = aiMuted ? 0f : aiLevel;
            float a1 = minBarH + (maxBarH - minBarH) * Math.min(1f, (aiMuted ? 0.05f : 0.30f) + effectiveAi * 1.15f);
            float a2 = minBarH + (maxBarH - minBarH) * Math.min(1f, (aiMuted ? 0.05f : 0.18f) + effectiveAi * 0.95f);

            aiBarPaint.setColor(aiMuted ? 0xFF71717A : 0xFFFCD34D);
            float[] heights = new float[]{u1, u2, a1, a2};
            for (int i = 0; i < 4; i++) {
                float left = startX + i * (barW + gap);
                float bh = heights[i];
                barRect.set(left, cy - bh / 2f, left + barW, cy + bh / 2f);
                canvas.drawRoundRect(barRect, barW / 2f, barW / 2f, i < 2 ? userBarPaint : aiBarPaint);
            }
        }
    }

    /** Compact crisp circular vector button for Mute AI and Stop Voice. */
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
            strokePaint.setStrokeWidth(Math.max(2f, dp(1.8f)));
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
                fillPaint.setColor(0x33F43F5E);
                canvas.drawCircle(cx, cy, r, fillPaint);
                strokePaint.setColor(0xFFFDA4AF);
                float arm = dp(5f);
                canvas.drawLine(cx - arm, cy - arm, cx + arm, cy + arm, strokePaint);
                canvas.drawLine(cx + arm, cy - arm, cx - arm, cy + arm, strokePaint);
                return;
            }

            fillPaint.setColor(muted ? 0x33F59E0B : 0x1FFFFFFF);
            canvas.drawCircle(cx, cy, r, fillPaint);
            strokePaint.setColor(muted ? 0xFFFBBF24 : 0xFFE4E4E7);

            // Minimal geometric speaker icon
            float sx = cx - dp(4.5f);
            canvas.drawRect(sx - dp(1.5f), cy - dp(2.2f), sx + dp(1.2f), cy + dp(2.2f), strokePaint);
            canvas.drawLine(sx + dp(1.2f), cy - dp(2.2f), sx + dp(4.6f), cy - dp(5f), strokePaint);
            canvas.drawLine(sx + dp(4.6f), cy - dp(5f), sx + dp(4.6f), cy + dp(5f), strokePaint);
            canvas.drawLine(sx + dp(4.6f), cy + dp(5f), sx + dp(1.2f), cy + dp(2.2f), strokePaint);

            if (muted) {
                // Crisp mute slash
                canvas.drawLine(cx + dp(2.2f), cy - dp(3f), cx + dp(6.6f), cy + dp(3f), strokePaint);
                canvas.drawLine(cx + dp(6.6f), cy - dp(3f), cx + dp(2.2f), cy + dp(3f), strokePaint);
            } else {
                // Sound wave arc
                RectF arc = new RectF(cx + dp(0.5f), cy - dp(4.2f), cx + dp(6.5f), cy + dp(4.2f));
                canvas.drawArc(arc, -48f, 96f, false, strokePaint);
            }
        }
    }
}
