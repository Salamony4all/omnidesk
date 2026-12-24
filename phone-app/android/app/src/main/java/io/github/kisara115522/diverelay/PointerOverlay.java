package io.github.kisara115522.diverelay;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.SystemClock;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;

/** A local hotspot stays visible even if the captured Mac cursor lags behind. */
final class PointerOverlay extends View {
    private final MainActivity app;
    private final Trackpad pad;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;
    private float centerX,centerY,span;
    private final Runnable timer=this::pulse;

    PointerOverlay(MainActivity app){
        super(app);
        this.app=app;
        density=getResources().getDisplayMetrics().density;
        pad=new Trackpad(ViewConfiguration.get(app).getScaledTouchSlop(),density,
            ViewConfiguration.getLongPressTimeout(),(action,x,y)->{
                Link link=app.link;
                return link!=null && link.pointer(action,x,y);
            });
        setVisibility(GONE);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    private void pulse(){
        long now=SystemClock.uptimeMillis();
        if(!app.live || !app.controlling || !app.foreground || app.heldPress!=0){
            cancel();return;
        }
        boolean held=pad.dragging();
        pad.pulse(now);
        if(!held && pad.dragging())performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        update();
    }

    private void update(){
        app.ui.removeCallbacks(timer);
        long delay=pad.nextDelay(SystemClock.uptimeMillis());
        if(delay>=0)app.ui.postDelayed(timer,delay);
        invalidate();
    }

    void cancel(){
        app.ui.removeCallbacks(timer);
        span=0;
        pad.cancel();
        invalidate();
    }

    void touch(MotionEvent e){
        int w=app.surface.getWidth(),h=app.surface.getHeight();
        if(w<=0 || h<=0 || app.heldPress!=0 || !app.foreground || !app.hasWindowFocus()){
            cancel();return;
        }
        int action=e.getActionMasked();
        if(action==MotionEvent.ACTION_CANCEL || action==MotionEvent.ACTION_POINTER_UP ||
            e.getPointerCount()>2){
            cancel();return;
        }
        if(e.getPointerCount()==2){
            // Two fingers move/scale the viewport. The remaining finger must lift
            // before a new stroke can start, so a pinch never commits a click.
            float cx=(e.getX(0)+e.getX(1))/2,cy=(e.getY(0)+e.getY(1))/2;
            float distance=(float)Math.hypot(e.getX(1)-e.getX(0),e.getY(1)-e.getY(0));
            if(action==MotionEvent.ACTION_POINTER_DOWN)cancel();
            if(span>density*12 && distance>density*12 && action==MotionEvent.ACTION_MOVE){
                double next=Math.max(1,Math.min(4,app.z*distance/span));
                double midX=app.surface.getLeft()+w*.5,midY=app.surface.getTop()+h*.5;
                app.setView(app.x+((centerX-midX)/app.z-(cx-midX)/next)/w,
                            app.y+((centerY-midY)/app.z-(cy-midY)/next)/h,next);
            }
            span=distance;
            centerX=cx;centerY=cy;
            return;
        }
        long now=SystemClock.uptimeMillis();
        if(now-e.getEventTime()>300){cancel();return;}
        switch(action){
            case MotionEvent.ACTION_DOWN: pad.start(e.getX(),e.getY(),w,h,now); break;
            case MotionEvent.ACTION_MOVE: pad.move(e.getX(),e.getY(),now); break;
            case MotionEvent.ACTION_UP: pad.end(e.getX(),e.getY(),now); break;
            default: cancel();return;
        }
        update();
    }

    @Override protected void onDraw(Canvas canvas){
        if(app.surface==null || !app.controlling)return;
        float px=app.surface.getLeft()+(float)pad.x()*(app.surface.getWidth()-1);
        float py=app.surface.getTop()+(float)pad.y()*(app.surface.getHeight()-1);
        float radius=density*(pad.dragging()?12:9);
        int color=pad.dragging()?0xffffa186:MainActivity.MINT;
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(4*density);
        paint.setColor(0xd7001013);
        canvas.drawCircle(px,py,radius,paint);
        paint.setStrokeWidth(2*density);
        paint.setColor(color);
        canvas.drawCircle(px,py,radius,paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xd7001013);
        canvas.drawCircle(px,py,3.2f*density,paint);
        paint.setColor(color);
        canvas.drawCircle(px,py,2*density,paint);
    }
}
