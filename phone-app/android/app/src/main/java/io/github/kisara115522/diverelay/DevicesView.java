package io.github.kisara115522.diverelay;

import android.content.Context;
import android.graphics.*;
import android.view.View;

/** Vector artwork for the connection screen, independent of density and font size. */
final class DevicesView extends View {
    private final Paint line=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint halo=new Paint(Paint.ANTI_ALIAS_FLAG);
    DevicesView(Context context) {
        super(context);
        line.setStrokeCap(Paint.Cap.ROUND);
        line.setStrokeJoin(Paint.Join.ROUND);
        halo.setShader(new RadialGradient(126,84,81,0x2674fbd0,0x0074fbd0,Shader.TileMode.CLAMP));
    }
    @Override protected void onDraw(Canvas canvas) {
        float s=Math.min(getWidth()/250f,getHeight()/166f);
        canvas.translate((getWidth()-250*s)*.5f,(getHeight()-166*s)*.5f);
        canvas.scale(s,s);
        canvas.drawCircle(126,84,112,halo);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeWidth(2.8f);
        line.setColor(0xffb1dfd2);
        canvas.drawRoundRect(48,38,185,126,8,8,line);
        canvas.drawLine(37,126,195,126,line);
        canvas.drawLine(41,130,186,130,line);
        line.setColor(0x778eedc8);
        canvas.drawLine(107,43,126,43,line);
        line.setColor(MainActivity.MINT);
        int[] bars={6,18,32,16,44,26,12,6};
        for(int i=0;i<bars.length;i++){
            float x=85+8*i;
            canvas.drawLine(x,82-bars[i]*.5f,x,82+bars[i]*.5f,line);
        }
        line.setColor(MainActivity.DARK);
        line.setStyle(Paint.Style.FILL);
        canvas.drawRoundRect(157,58,210,142,11,11,line);
        line.setStyle(Paint.Style.STROKE);
        line.setColor(MainActivity.MINT);
        canvas.drawRoundRect(162,63,205,137,8,8,line);
        canvas.drawLine(179,69,188,69,line);
        canvas.drawLine(178,131,189,131,line);
        for(int i=0;i<5;i++) {
            int h=new int[]{2,6,10,5,2}[i];
            canvas.drawLine(173+i*5,100-h,173+i*5,100+h,line);
        }
    }
}
