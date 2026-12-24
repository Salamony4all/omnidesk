package io.github.kisara115522.diverelay;

/** Run with assertions enabled. No microphone, clock or socket required. */
public final class TalkPressTest {
    public static void main(String[] args) {
        TalkPress talk=new TalkPress();
        assert talk.begin(500,150,true)==0;
        assert talk.begin(500,500,false)==0;
        int first=talk.begin(500,500,true);
        assert first>0 && talk.begin(520,500,true)==0;
        assert !talk.lost(true,0);
        assert !talk.expired(949,910);
        assert talk.expired(950,910);
        assert talk.end()==first && talk.end()==0;
        int second=talk.begin(1000,995,true);
        assert second!=first && second>0;
        assert !talk.denied(first,0) && !talk.denied(0,first);
        assert !talk.lost(true,first);
        assert !talk.denied(second,0);
        assert !talk.lost(true,second) && !talk.expired(1600,1500);
        assert talk.expired(1850,1500);
        assert talk.lost(true,0) && talk.lost(true,first);
        assert talk.lost(false,second);
        assert talk.end()==second;
        int third=talk.begin(2000,1990,true);
        assert talk.denied(0,third);
        assert talk.end()==third && !talk.denied(0,third);
        assert !talk.expired(3000,2000);
        System.out.println("PASS stale start, missing grant, active timeout, revocation, late replies and release");
    }
}
