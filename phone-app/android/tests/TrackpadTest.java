package io.github.kisara115522.diverelay;

import java.util.ArrayList;
import java.util.List;

/** Exercise relative touch gestures without an Android device or network. */
public final class TrackpadTest {
    public static void main(String[] args) {
        List<String> sent=new ArrayList<>();
        Trackpad pad=new Trackpad(6,2,450,(type,x,y)->{
            assert x>=0 && x<=1 && y>=0 && y<=1;
            sent.add(type);
            return true;
        });
        pad.start(790,47,800,500,0);
        pad.end(791,45,100);
        assert sent.equals(List.of("click"));
        assert pad.x()==.5 && pad.y()==.5; // Tapping the corner never warps the cursor there.

        sent.clear();
        pad.start(500,10,800,500,500);
        pad.move(540,10,566);
        pad.move(546,10,574);
        assert pad.nextDelay(574)==9;
        pad.end(547,10,580);
        assert sent.equals(List.of("move"));
        pad.pulse(583);
        assert sent.equals(List.of("move","move"));
        double first=pad.x();
        assert first>.5 && pad.y()==.5 && pad.nextDelay(1000)==-1;
        pad.start(40,120,800,500,1200);
        assert pad.x()==first;
        pad.end(40,120,1280);
        assert sent.equals(List.of("move","move","click"));
        assert pad.x()==first && pad.y()==.5;
        pad.start(20,20,800,500,1400);
        pad.move(1050,-550,1410);
        assert pad.x()==1 && pad.y()==0;
        pad.move(1040,-540,1430);
        assert pad.x()<1 && pad.y()>0;
        pad.cancel();

        sent.clear();
        pad.start(80,80,800,500,1700);
        pad.pulse(2149);
        assert sent.isEmpty();
        pad.pulse(2150);
        assert pad.dragging() && sent.equals(List.of("down"));
        pad.pulse(2294);
        assert pad.nextDelay(2294)==1;
        pad.pulse(2295);
        pad.move(50,120,2315);
        pad.end(48,123,2320);
        assert sent.equals(List.of("down","drag","drag","up"));
        assert !pad.dragging() && pad.nextDelay(2560)==-1;

        // Cancel is shared by multitouch, voice, orientation, lost focus and exit.
        sent.clear();
        pad.start(400,100,800,500,2500);
        pad.pulse(2950);
        pad.cancel();pad.cancel();
        pad.pulse(3300);pad.end(100,200,3350);
        assert sent.equals(List.of("down","cancel"));
        pad.start(480,100,800,500,3400);
        pad.cancel();pad.end(480,100,3500);
        assert sent.equals(List.of("down","cancel"));

        // A denied press cannot turn into a click or resume dragging.
        sent.clear();
        Trackpad offline=new Trackpad(6,2,450,(type,x,y)->{sent.add(type);return false;});
        offline.start(10,10,100,100,0);
        offline.pulse(450);
        offline.move(40,40,490);
        offline.end(50,50,500);
        assert !offline.dragging() && sent.equals(List.of("down"));

        // A delayed long-press timeout is ignored. A blocked UI cancels an existing drag.
        sent.clear();
        pad.start(10,10,400,400,4000);
        pad.pulse(4800);
        assert sent.isEmpty() && pad.nextDelay(4800)==-1;
        pad.start(10,10,400,400,5000);
        pad.pulse(5450);pad.pulse(5850);
        assert sent.equals(List.of("down","cancel")) && !pad.dragging();

        // Never send more than one move per 17 ms, even at high touch sampling rates.
        sent.clear();
        pad.start(100,100,800,500,6000);
        for(int i=0;i<1000;i++)pad.move(110+i,100,6000+i);
        assert sent.size()<=60 && !sent.contains("down") && !sent.contains("click");
        pad.cancel();
        System.out.println("PASS relative motion, click target, edges, hold and drag, release, cancellation, denied input and throttling");
    }
}
