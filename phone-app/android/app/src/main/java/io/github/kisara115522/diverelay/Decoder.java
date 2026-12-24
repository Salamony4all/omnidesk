package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;

import android.media.MediaCodec;
import android.media.MediaFormat;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Surface;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicInteger;

final class Decoder {
    interface Listener {
        void size(int width, int height);
        void frame();
        void requestKey();
        void fail(String error);
    }
    private final Listener listener;
    private final HandlerThread thread = new HandlerThread("AVC", android.os.Process.THREAD_PRIORITY_DISPLAY);
    private final Handler handler;
    private final AtomicInteger pending = new AtomicInteger();
    private final Surface surface;
    private MediaCodec codec;
    private boolean needKey = true;
    private volatile boolean closed;
    private long previousPts = -1, epoch;
    private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

    Decoder(Surface surface, Listener l) {
        listener = l;
        this.surface = surface;
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    private static int find(byte[] data, int from) {
        for (int i=from;i+4<data.length;i++)
            if (data[i]==0 && data[i+1]==0 && data[i+2]==0 && data[i+3]==1) return i;
        return data.length;
    }

    private void configure(byte[] b) throws Exception {
        int pps = find(b,14), end = find(b,pps+5);
        if ((b[13]&31)!=7 || pps+5>=b.length || (b[pps+4]&31)!=8) throw new IllegalArgumentException();
        int[] size=AvcSize.from(b,14,pps);
        MediaFormat fmt = MediaFormat.createVideoFormat("video/avc",size[0],size[1]);
        fmt.setByteBuffer("csd-0", ByteBuffer.wrap(b,9,pps-9).slice());
        fmt.setByteBuffer("csd-1", ByteBuffer.wrap(b,pps,end-pps).slice());
        fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE,4*1024*1024);
        fmt.setInteger(MediaFormat.KEY_PRIORITY,0);
        codec = MediaCodec.createDecoderByType("video/avc");
        if (Build.VERSION.SDK_INT>=30 && codec.getCodecInfo().getCapabilitiesForType("video/avc")
                .isFeatureSupported("low-latency")) fmt.setInteger(MediaFormat.KEY_LOW_LATENCY,1);
        codec.configure(fmt,surface,null,0);
        codec.start();
    }

    void enqueue(byte[] data, Runnable ack) {
        if (closed || data.length<14) return;
        pending.incrementAndGet();
        handler.post(()->{
            try {
                if (closed) return;
                boolean key = data[8]!=0;
                if (pending.get()>3 && !key) { recover(); return; }
                if (needKey && !key) { listener.requestKey();return; }
                if (codec==null) configure(data);
                drain();
                int i = codec.dequeueInputBuffer(5000);
                if (i<0) { recover();return; }
                ByteBuffer buf=codec.getInputBuffer(i);
                if (buf==null || buf.capacity()<data.length-9) throw new IllegalArgumentException();
                buf.clear();
                buf.put(data,9,data.length-9);
                long pts = ByteBuffer.wrap(data).getInt(4)&0xffffffffL;
                if (pts<previousPts) epoch+=1L<<32;
                previousPts=pts;
                codec.queueInputBuffer(i,0,data.length-9,(epoch+pts)*1000/90,key?MediaCodec.BUFFER_FLAG_KEY_FRAME:0);
                needKey=false;
                drain();
                handler.removeCallbacks(pump);
                handler.postDelayed(pump,4);
            } catch (Exception err) {
                listener.fail(tr("当前画质解码失败，请在 Mac 停止主机，将串流宽度改为 1280 后重新启动。"));
            } finally {
                pending.decrementAndGet();
                if (!closed) ack.run();
            }
        });
    }

    private final Runnable pump=new Runnable() {
        @Override public void run() {
            if (closed || codec==null) return;
            try { drain();handler.postDelayed(this,5); }
            catch (IllegalStateException e) { listener.fail(tr("解码器已停止")); }
        }
    };

    private void recover() { needKey=true;listener.requestKey(); }

    private void drain() {
        if (codec==null) return;
        int newest=-1;
        for (;;) {
            int i=codec.dequeueOutputBuffer(info,0);
            if (i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                MediaFormat f=codec.getOutputFormat();
                int w=f.getInteger("width"),h=f.getInteger("height");
                if (f.containsKey("crop-right")) {
                    w=f.getInteger("crop-right")-f.getInteger("crop-left")+1;
                    h=f.getInteger("crop-bottom")-f.getInteger("crop-top")+1;
                }
                listener.size(w,h);
            } else if (i>=0) {
                if (newest>=0) codec.releaseOutputBuffer(newest,false);
                newest=i;
            } else break;
        }
        if (newest>=0) {
            codec.releaseOutputBuffer(newest,true);
            listener.frame();
        }
    }

    void close() {
        if (closed) return;
        closed=true;
        handler.post(()->{
            if (codec!=null) codec.release();
            thread.quitSafely();
        });
    }
}
