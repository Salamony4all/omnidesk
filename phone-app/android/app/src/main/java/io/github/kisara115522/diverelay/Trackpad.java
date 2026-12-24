package io.github.kisara115522.diverelay;

/** A single relative finger stroke. All times are in monotonic uptime milliseconds. */
final class Trackpad {
    interface Sink {boolean send(String action,double x,double y);}
    private final Sink output;
    private final double slop, density;
    private final long holdDelay;
    private double width,height,lastX,lastY;
    private double x=.5,y=.5;
    private long started,lastSample,lastMove=-1000;
    private boolean touching,moving,dragging,pending;

    Trackpad(double slop,double density,long holdDelay,Sink output) {
        this.slop=slop;
        this.density=density;
        this.holdDelay=holdDelay;
        this.output=output;
    }

    double x(){return x;}
    double y(){return y;}
    boolean dragging(){return dragging;}

    void start(double px,double py,double w,double h,long now) {
        cancel();
        if(w<=0 || h<=0)return;
        width=w;height=h;
        lastX=px;lastY=py;
        started=lastSample=now;
        touching=true;
    }

    void move(double px,double py,long now) {
        if(!touching)return;
        double dx=px-lastX,dy=py-lastY;
        double distance=Math.hypot(dx,dy);
        if(distance==0 || (!moving && !dragging && distance<=slop))return;
        // Slow strokes give pixel control. A fast stroke can cross a wide desktop.
        double speed=distance/(density*Math.max(8,now-lastSample));
        double gain=.65+Math.min(1.85,speed*1.3);
        x=Math.max(0,Math.min(1,x+dx*gain/width));
        y=Math.max(0,Math.min(1,y+dy*gain/height));
        lastSample=now;lastX=px;lastY=py;
        moving=pending=true;
        pulse(now);
    }

    long nextDelay(long now) {
        if(pending)return Math.max(0,lastMove+17-now);
        if(dragging)return Math.max(0,lastMove+145-now);
        if(touching && !moving)return Math.max(0,started+holdDelay-now);
        return -1;
    }

    void pulse(long now) {
        if(nextDelay(now)!=0)return;
        // A delayed UI callback must not initiate or revive a stale press.
        if((dragging && now-lastMove>=350) || (pending && now-lastSample>=300)
                || (touching && !moving && !dragging && now-started>=holdDelay+300)){
            cancel();
            return;
        }
        if(touching && !moving && !dragging) {
            dragging=output.send("down",x,y);
            if(!dragging)touching=false;
        } else {
            pending=false;
            if(!output.send(dragging?"drag":"move",x,y))cancel();
        }
        lastMove=now;
    }

    void end(double px,double py,long now) {
        if(!touching)return;
        move(px,py,now);
        if(!touching)return;
        if(dragging) {
            pending=false;
            output.send("up",x,y);
        } else if(!moving && now-started<holdDelay) {
            output.send("click",x,y);
        }
        touching=moving=dragging=false;
    }

    void cancel() {
        if(dragging)output.send("cancel",x,y);
        touching=moving=dragging=pending=false;
    }
}
