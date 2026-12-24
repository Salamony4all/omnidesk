package io.github.kisara115522.diverelay;

/** Link serializes transitions. The microphone thread only reads the current ID. */
final class TalkPress {
    private int serial;
    private volatile int current;
    private long started;
    private boolean accepted;

    int id() { return current; }

    int begin(long now,long lastTick,boolean enabled) {
        if(current!=0 || !enabled || now-lastTick>=350)return 0;
        started=now;
        accepted=false;
        current=++serial;
        return current;
    }

    boolean expired(long now,long lastTick) {
        return current!=0 && (now-lastTick>=350 || (!accepted && now-started>=450));
    }

    boolean denied(int granted,int rejected) {
        if(current==0)return false;
        if(granted==current)accepted=true;
        return rejected==current;
    }

    boolean lost(boolean enabled,int hostPress) {
        // A heartbeat may have been queued before the host received "down".
        return current!=0 && (!enabled || (accepted && hostPress!=current));
    }

    int end() {
        int old=current;
        current=0;
        return old;
    }
}
