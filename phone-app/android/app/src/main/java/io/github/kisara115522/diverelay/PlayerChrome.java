package io.github.kisara115522.diverelay;

import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

final class PlayerChrome {
    private static final int MINT = 0xFF45EBB9;
    private static final int MINT_SOFT = 0xFF8EFAD8;
    private static final int INK_DARK = 0xFF071511;
    private static final int INK_LIGHT = 0xFFEDF4F6;
    private static final int GLASS_BG = 0xCC0F161A;
    private static final int GLASS_STROKE = 0x24FFFFFF;
    private static final int CORAL = 0xFFFF8066;
    private static final int CORAL_DEEP = 0xFFE84C3B;
    private static final int CORAL_INK = 0xFF190806;

    private static final int ICON_NONE = 0;
    private static final int ICON_MIC = 1;
    private static final int ICON_WAVE = 2;
    private static final int ICON_STOP = 3;
    private static final int ICON_LIVE_STOP = 4;
    private static final int ICON_DOT = 5;
    private static final int ICON_CHEVRON = 6;
    private static final int ICON_POWER = 7;
    private static final int ICON_ROTATE = 8;
    private static final int ICON_AUTO = 9;
    private static final int ICON_FIT = 10;
    private static final int ICON_POINTER = 11;

    private static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);

    private PlayerChrome() {}

    static Drawable scrim(boolean top) {
        int[] colors = {0xD905080A, 0x9E05080A, 0x4805080A, 0x1205080A, 0x0005080A};
        float[] stops = {0f, 0.28f, 0.58f, 0.82f, 1f};
        GradientDrawable d = new GradientDrawable();
        d.setOrientation(top ? GradientDrawable.Orientation.TOP_BOTTOM : GradientDrawable.Orientation.BOTTOM_TOP);
        if (android.os.Build.VERSION.SDK_INT >= 29) d.setColors(colors, stops);
        else d.setColors(colors);
        return d;
    }

    static void button(TextView view, String kind, boolean selected) {
        if (view == null) return;
        String k = kind == null ? "" : kind;
        boolean menu = "menu".equals(k);
        boolean disconnect = "disconnect".equals(k);
        boolean empty = view.getText() == null || view.getText().length() == 0;

        int fill, stroke, fg, iconTint, ripple;
        if (menu) {
            fill = selected ? 0xDE0E2620 : 0xC80B1216;
            stroke = selected ? 0x9945EBB9 : 0x22FFFFFF;
            fg = selected ? MINT_SOFT : INK_LIGHT;
            iconTint = MINT;
            ripple = 0x2A45EBB9;
        } else if (disconnect) {
            fill = selected ? 0xF0E65B47 : 0xCC1E1212;
            stroke = selected ? 0x66FFD2C7 : 0x45FF8670;
            fg = selected ? CORAL_INK : 0xFFFFB2A2;
            iconTint = selected ? CORAL_INK : CORAL;
            ripple = 0x33FF8066;
        } else if (selected) {
            fill = 0xF245EBB9;
            stroke = 0x66D2FFEF;
            fg = INK_DARK;
            iconTint = INK_DARK;
            ripple = 0x26071511;
        } else {
            fill = GLASS_BG;
            stroke = GLASS_STROKE;
            fg = INK_LIGHT;
            iconTint = INK_LIGHT;
            ripple = 0x28FFFFFF;
        }

        int minH = dp(view, 44);
        configureText(view, 13f, fg, 0.01f);
        view.setMinHeight(minH);
        view.setMinimumHeight(minH);
        view.setMinWidth(minH);
        view.setMinimumWidth(minH);
        view.setElevation(0f);
        view.setStateListAnimator(null);
        view.setBackground(ripplePill(fill, stroke, Math.max(1, dp(view, 1)), dpf(view, 22f), ripple));

        if (menu) {
            Drawable dot = icon(ICON_DOT, iconTint, dp(view, 10));
            Drawable chev = icon(ICON_CHEVRON, selected ? MINT : 0x99DCE8EC, dp(view, 14));
            view.setCompoundDrawables(dot, null, chev, null);
            view.setCompoundDrawablePadding(dp(view, empty ? 4 : 7));
            view.setPadding(dp(view, 12), dp(view, 8), dp(view, 10), dp(view, 8));
            view.setGravity(empty ? Gravity.CENTER : Gravity.CENTER_VERTICAL);
            return;
        }

        int glyph = iconForKind(k);
        int iconPx = dp(view, 18);
        Drawable left = glyph == ICON_NONE ? null : icon(glyph, iconTint, iconPx);
        view.setCompoundDrawables(left, null, null, null);
        view.setGravity(Gravity.CENTER);
        if (empty && left != null) {
            int padH = dp(view, 13);
            ViewGroup.LayoutParams lp = view.getLayoutParams();
            if (lp != null && lp.width > iconPx) padH = (lp.width - iconPx) / 2;
            view.setCompoundDrawablePadding(0);
            view.setPadding(padH, dp(view, 10), padH, dp(view, 10));
        } else {
            view.setCompoundDrawablePadding(left == null ? 0 : dp(view, 6));
            view.setPadding(dp(view, 12), dp(view, 8), dp(view, 13), dp(view, 8));
        }
    }

    static void voice(TextView view, boolean liveMode, boolean transmitting, boolean compact) {
        if (view == null) return;
        int topColor, botColor, border, halo, fg, iconTint, ripple, glyph;
        if (transmitting) {
            if (liveMode) {
                topColor = 0xF5F25A48;
                botColor = 0xF5D94232;
                border = 0x99FFE0D8;
                halo = 0x52FF6852;
                fg = 0xFFFFF8F6;
                iconTint = 0xFFFFF8F6;
                ripple = 0x2EFFFFFF;
                glyph = ICON_LIVE_STOP;
            } else {
                topColor = 0xF5FF876D;
                botColor = 0xF5F06950;
                border = 0x77FFD7CC;
                halo = 0x42FF7A61;
                fg = CORAL_INK;
                iconTint = CORAL_INK;
                ripple = 0x26190806;
                glyph = ICON_STOP;
            }
        } else if (liveMode) {
            topColor = 0xEB0E2620;
            botColor = 0xEB091A16;
            border = 0xF250F2C2;
            halo = 0x4845EBB9;
            fg = 0xFFA6FCE1;
            iconTint = 0xFF5AF4C7;
            ripple = 0x3345EBB9;
            glyph = ICON_WAVE;
        } else {
            topColor = 0xEA0E171B;
            botColor = 0xEA091013;
            border = 0xCC45EBB9;
            halo = 0x3045EBB9;
            fg = 0xFFF0F7F5;
            iconTint = MINT;
            ripple = 0x3345EBB9;
            glyph = ICON_MIC;
        }

        int minW = dp(view, compact ? 152 : 184);
        int minH = dp(view, compact ? 48 : 56);
        configureText(view, compact ? 13f : 14.5f, fg, 0.015f);
        view.setMinWidth(minW);
        view.setMinimumWidth(minW);
        view.setMinHeight(minH);
        view.setMinimumHeight(minH);
        view.setGravity(Gravity.CENTER);
        view.setElevation(0f);
        view.setStateListAnimator(null);

        int padH = dp(view, compact ? 13 : 16);
        int padV = dp(view, compact ? 8 : 10);
        view.setPadding(padH, padV, padH, padV);
        view.setCompoundDrawables(icon(glyph, iconTint, dp(view, compact ? 17 : 19)), null, null, null);
        view.setCompoundDrawablePadding(dp(view, compact ? 6 : 8));
        view.setBackground(voiceBg(view, topColor, botColor, border, halo, ripple));
    }

    static void panel(View view) {
        if (view == null) return;
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xCC0B1114);
        bg.setCornerRadius(dpf(view, 14f));
        bg.setStroke(Math.max(1, dp(view, 1)), 0x22E2F2EC);
        view.setBackground(bg);
        view.setPadding(dp(view, 12), dp(view, 8), dp(view, 12), dp(view, 8));
        view.setElevation(0f);
    }

    private static void configureText(TextView v, float sp, int color, float spacing) {
        v.setAutoSizeTextTypeWithDefaults(TextView.AUTO_SIZE_TEXT_TYPE_NONE);
        v.setSingleLine(true);
        v.setMaxLines(1);
        v.setEllipsize(TextUtils.TruncateAt.END);
        v.setIncludeFontPadding(false);
        v.setAllCaps(false);
        v.setTypeface(MEDIUM);
        v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        v.setTextColor(color);
        v.setLetterSpacing(spacing);
    }

    private static Drawable ripplePill(int fill, int stroke, int strokePx, float radius, int ripple) {
        GradientDrawable content = new GradientDrawable();
        content.setColor(fill);
        content.setCornerRadius(radius);
        if (strokePx > 0) content.setStroke(strokePx, stroke);
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.WHITE);
        mask.setCornerRadius(radius);
        return new RippleDrawable(ColorStateList.valueOf(ripple), content, mask);
    }

    private static Drawable voiceBg(View v, int top, int bot, int border, int halo, int ripple) {
        float outerR = dpf(v, 28f);
        float innerR = dpf(v, 26f);
        GradientDrawable glow = new GradientDrawable();
        glow.setColor(Color.TRANSPARENT);
        glow.setCornerRadius(outerR);
        glow.setStroke(Math.max(2, dp(v, 3)), halo);

        GradientDrawable body = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{top, bot});
        body.setCornerRadius(innerR);
        body.setStroke(Math.max(1, Math.round(dpf(v, 1.35f))), border);

        LayerDrawable layers = new LayerDrawable(new Drawable[]{glow, body});
        int inset = dp(v, 2);
        layers.setLayerInset(1, inset, inset, inset, inset);

        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.WHITE);
        mask.setCornerRadius(outerR);
        return new RippleDrawable(ColorStateList.valueOf(ripple), layers, mask);
    }

    private static int iconForKind(String kind) {
        return switch (kind) {
            case "auto" -> ICON_AUTO;
            case "rotate" -> ICON_ROTATE;
            case "disconnect" -> ICON_POWER;
            case "fit" -> ICON_FIT;
            case "pointer" -> ICON_POINTER;
            case "mode" -> ICON_WAVE;
            default -> ICON_NONE;
        };
    }

    private static Drawable icon(int type, int color, int sizePx) {
        Drawable d = new IconDrawable(type, color, sizePx);
        d.setBounds(0, 0, sizePx, sizePx);
        return d;
    }

    private static int dp(View v, int dp) {
        return Math.round(dp * v.getResources().getDisplayMetrics().density);
    }

    private static float dpf(View v, float dp) {
        return dp * v.getResources().getDisplayMetrics().density;
    }

    private static final class IconDrawable extends Drawable {
        private final int type;
        private final int color;
        private final int size;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF oval = new RectF();
        private final Path path = new Path();
        private int alpha = 255;

        IconDrawable(int type, int color, int size) {
            this.type = type;
            this.color = color;
            this.size = size;
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override
        public void draw(Canvas c) {
            Rect b = getBounds();
            int s = Math.min(b.width(), b.height());
            if (s <= 0) return;
            float u = s / 24f;
            int a = (Color.alpha(color) * alpha) / 255;
            paint.setColor(color);
            paint.setAlpha(a);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.0f * u);
            c.save();
            c.translate(b.left + (b.width() - s) * 0.5f, b.top + (b.height() - s) * 0.5f);
            switch (type) {
                case ICON_MIC -> {
                    oval.set(8.8f * u, 3.0f * u, 15.2f * u, 13.0f * u);
                    c.drawRoundRect(oval, 3.2f * u, 3.2f * u, paint);
                    oval.set(5.5f * u, 6.2f * u, 18.5f * u, 16.8f * u);
                    c.drawArc(oval, 0f, 180f, false, paint);
                    c.drawLine(12f * u, 16.8f * u, 12f * u, 20.8f * u, paint);
                    c.drawLine(8.8f * u, 20.8f * u, 15.2f * u, 20.8f * u, paint);
                }
                case ICON_WAVE -> {
                    paint.setStrokeWidth(2.2f * u);
                    c.drawLine(4.5f * u, 9.5f * u, 4.5f * u, 14.5f * u, paint);
                    c.drawLine(9.5f * u, 4.8f * u, 9.5f * u, 19.2f * u, paint);
                    c.drawLine(14.5f * u, 7.2f * u, 14.5f * u, 16.8f * u, paint);
                    c.drawLine(19.5f * u, 10.0f * u, 19.5f * u, 14.0f * u, paint);
                }
                case ICON_STOP -> {
                    paint.setStyle(Paint.Style.FILL);
                    oval.set(5.5f * u, 5.5f * u, 18.5f * u, 18.5f * u);
                    c.drawRoundRect(oval, 3.2f * u, 3.2f * u, paint);
                }
                case ICON_LIVE_STOP -> {
                    paint.setStrokeWidth(1.8f * u);
                    c.drawCircle(12f * u, 12f * u, 9.2f * u, paint);
                    paint.setStyle(Paint.Style.FILL);
                    oval.set(8.2f * u, 8.2f * u, 15.8f * u, 15.8f * u);
                    c.drawRoundRect(oval, 2.0f * u, 2.0f * u, paint);
                }
                case ICON_DOT -> {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setAlpha((a * 72) / 255);
                    c.drawCircle(12f * u, 12f * u, 10.2f * u, paint);
                    paint.setAlpha(a);
                    c.drawCircle(12f * u, 12f * u, 5.4f * u, paint);
                }
                case ICON_CHEVRON -> {
                    path.reset();
                    path.moveTo(6.5f * u, 9.5f * u);
                    path.lineTo(12f * u, 15.0f * u);
                    path.lineTo(17.5f * u, 9.5f * u);
                    c.drawPath(path, paint);
                }
                case ICON_POWER -> {
                    c.drawLine(12f * u, 3.2f * u, 12f * u, 11.4f * u, paint);
                    oval.set(4.2f * u, 5.2f * u, 19.8f * u, 20.8f * u);
                    c.drawArc(oval, -52f, 284f, false, paint);
                }
                case ICON_ROTATE -> {
                    oval.set(4.6f * u, 4.6f * u, 19.4f * u, 19.4f * u);
                    c.drawArc(oval, 45f, 270f, false, paint);
                    path.reset();
                    path.moveTo(13.8f * u, 7.0f * u);
                    path.lineTo(17.5f * u, 7.0f * u);
                    path.lineTo(17.5f * u, 3.3f * u);
                    c.drawPath(path, paint);
                }
                case ICON_AUTO -> {
                    oval.set(4.2f * u, 4.2f * u, 19.8f * u, 19.8f * u);
                    c.drawArc(oval, 200f, 120f, false, paint);
                    c.drawArc(oval, 20f, 120f, false, paint);
                    path.reset();
                    path.moveTo(14.8f * u, 7.2f * u);
                    path.lineTo(18.1f * u, 7.1f * u);
                    path.lineTo(18.0f * u, 3.8f * u);
                    path.moveTo(9.2f * u, 16.8f * u);
                    path.lineTo(5.9f * u, 16.9f * u);
                    path.lineTo(6.0f * u, 20.2f * u);
                    c.drawPath(path, paint);
                    paint.setStyle(Paint.Style.FILL);
                    c.drawCircle(12f * u, 12f * u, 1.7f * u, paint);
                }
                case ICON_FIT -> {
                    path.reset();
                    path.moveTo(4.2f * u, 8.8f * u); path.lineTo(4.2f * u, 4.2f * u); path.lineTo(8.8f * u, 4.2f * u);
                    path.moveTo(15.2f * u, 4.2f * u); path.lineTo(19.8f * u, 4.2f * u); path.lineTo(19.8f * u, 8.8f * u);
                    path.moveTo(19.8f * u, 15.2f * u); path.lineTo(19.8f * u, 19.8f * u); path.lineTo(15.2f * u, 19.8f * u);
                    path.moveTo(8.8f * u, 19.8f * u); path.lineTo(4.2f * u, 19.8f * u); path.lineTo(4.2f * u, 15.2f * u);
                    c.drawPath(path, paint);
                }
                case ICON_POINTER -> {
                    path.reset();
                    path.moveTo(5.5f * u, 4.0f * u);
                    path.lineTo(19.0f * u, 11.2f * u);
                    path.lineTo(12.8f * u, 13.0f * u);
                    path.lineTo(10.8f * u, 19.2f * u);
                    path.close();
                    c.drawPath(path, paint);
                }
                default -> {}
            }
            c.restore();
        }

        @Override public void setAlpha(int a) { alpha = a; invalidateSelf(); }
        @Override public void setColorFilter(ColorFilter cf) { paint.setColorFilter(cf); invalidateSelf(); }
        @Override public int getIntrinsicWidth() { return size; }
        @Override public int getIntrinsicHeight() { return size; }
        @SuppressWarnings("deprecation") @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
