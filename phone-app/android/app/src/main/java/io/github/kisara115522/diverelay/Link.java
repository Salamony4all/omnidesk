package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import android.view.Surface;
import java.nio.ByteBuffer;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.*;
import okio.ByteString;
import org.json.JSONObject;

final class Link extends WebSocketListener implements Decoder.Listener {
    interface UI {
        void size(int w,int h);
        void firstFrame();
        void status(String mode,int fps,int level,boolean active);
        void finish(String msg,boolean rejected);
        void locked(Boolean sharing,Boolean tailnet,String verified,String peer);
        void rect(double x,double y,double zoom);
        void audioError(int press);
        void skyMessage(String message,boolean ok);
    }

    static final OkHttpClient HTTP = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(7,TimeUnit.SECONDS).build();
    private final UI ui;
    private final ScheduledExecutorService timer=Executors.newSingleThreadScheduledExecutor();
    private final AtomicInteger frames=new AtomicInteger();
    private final Decoder decoder;
    private volatile WebSocket socket;
    private volatile int beacon;
    private final TalkPress talk=new TalkPress();
    private volatile boolean closed;
    private volatile String mode="off";
    private volatile long last=now();
    private long fpsTime=now(),lastKey=0;
    private volatile long first=now();
    private int fps;
    private final Pairing pairing;
    private boolean challenged,ready;
    private volatile boolean control,clicks,pointerEnabled;
    boolean hasFrame(){return first==0 && !closed;}
    boolean canClick(){return clicks && hasFrame();}
    boolean canPoint(){return canClick() && pointerEnabled;}
    private boolean dragging;
    private double dragX,dragY;
    private long viewChanged=-1000;

    private void cancelDrag(){
        if(!dragging)return;
        dragging=false;
        sendPointer("cancel",dragX,dragY);
    }
    private boolean sendPointer(String action,double x,double y){
        return socket.send("{\"type\":\"pointer\",\"action\":\""+action+"\",\"x\":"+x+",\"y\":"+y+",\"beacon\":"+beacon+"}");
    }
    synchronized boolean pointer(String action,double x,double y){
        boolean cancel="cancel".equals(action);
        if(cancel || !canPoint() || talk.id()!=0 || now()-last>300 || now()-viewChanged<330
                || !(x>=0 && x<=1 && y>=0 && y<=1) || socket.queueSize()>4096){
            cancelDrag();
            return false;
        }
        // A refused or interrupted press cannot be revived by a delayed drag.
        if(("drag".equals(action) || "up".equals(action))!=dragging)return false;
        if(!sendPointer(action,x,y)){
            cancelDrag();
            return false;
        }
        dragging="down".equals(action) || "drag".equals(action);
        dragX=x;dragY=y;
        return true;
    }
    private volatile long busyUntil=0;
    boolean canControl() { return control && first==0 && !closed; }
    void skydive(String action) {
        if(!canControl() || now()-last>300 || now()<busyUntil) {
            ui.skyMessage(tr("请等待连接就绪或上一条操作完成"),false);return;
        }
        busyUntil=now()+7400;
        socket.send("{\"type\":\"skydive\",\"action\":\""+action+"\",\"beacon\":"+beacon+"}");
    }
    static long now() {return SystemClock.elapsedRealtime();}

    Link(Pairing pairing, Surface surface, UI ui) {
        this.pairing=pairing;
        OkHttpClient client=pairing.pin.isEmpty()?HTTP:LanIdentity.client(HTTP,pairing.uri,pairing.pin);
        Request req=new Request.Builder().url(pairing.origin+"/stream").header("Origin",pairing.origin).build();
        this.ui=ui;
        decoder=new Decoder(surface,this);
        socket=client.newWebSocket(req,this);
        timer.scheduleWithFixedDelay(()->{
            long gap;
            synchronized(this) {
                long time=now();
                gap=time-last;
                if(gap>300)cancelDrag();
                if(talk.expired(time,last)) interruptTalk(talk.id());
            }
            if (gap>(beacon==0?12000:5000)) fail(tr("连接超时，请确认 Mac 在线"));
        },100,100,TimeUnit.MILLISECONDS);
    }
    @Override public void onOpen(WebSocket ws,Response r) {
        try {if (!closed) ws.send(pairing.hello());}
        catch (Exception e) {fail(tr("设备密钥不可用，请重新扫码"),true);}
    }
    @Override public void onMessage(WebSocket ws,ByteString packet) {
        if (closed) return;
        if (!ready || packet.size()<14 || packet.size()>10_000_000) {fail(tr("视频包格式异常"));return;}
        byte[] data=packet.toByteArray();
        long seq=ByteBuffer.wrap(data).getInt() & 0xffffffffL;
        decoder.enqueue(data,()->ws.send("ack:"+seq));
    }
    @Override public void onMessage(WebSocket ws,String s) {
        if (closed) return;
        try {
            JSONObject j=new JSONObject(s);
            String type=j.getString("type");
            if (!ready) {
                if (!challenged && type.equals("challenge")) {
                    challenged=true;
                    ws.send(pairing.sign(j.getString("nonce")));
                } else if (challenged && type.equals("ready")) {
                    pairing.ready();
                    ready=true;
                    first=last=now();
                } else fail(tr("身份验证失败"),true);
                return;
            }
            switch(type) {
                case "locked":
                    locked(j.opt("sharing") instanceof Boolean ? j.getBoolean("sharing") : null,
                           j.opt("tailnet") instanceof Boolean ? j.getBoolean("tailnet") : null, j.optString("tailnetIPv4",""));
                    break;
                case "tick":
                    synchronized(this) {
                        long time=now();
                        mode=j.getString("mode");
                        if(talk.expired(time,last) || talk.lost(!mode.equals("off"),j.optInt("press")))
                            interruptTalk(talk.id());
                        last=time;
                        beacon=j.getInt("beacon");
                        control=j.optBoolean("skydive",false);
                        clicks=j.optBoolean("clicks",false);
                        pointerEnabled=j.optBoolean("pointer",false);
                        if(!clicks || !pointerEnabled)cancelDrag();
                        ws.send("{\"type\":\"pong\",\"beacon\":"+beacon+",\"press\":"+talk.id()+"}");
                    }
                    if (last-fpsTime>=1000) {
                        fps=(int)Math.round(frames.getAndSet(0)*1000.0/(last-fpsTime));
                        fpsTime=last;
                    }
                    if (first>0 && last-first>10000) { fail(tr("未收到可解码画面，请检查 Mac 录屏权限"));return; }
                    ui.status(mode,fps,j.optInt("peak"),j.optInt("press")!=0);
                    break;
                case "skydive":
                    busyUntil=0;
                    ui.skyMessage(tr(j.optString("message","请查看 Mac 画面")),j.optBoolean("ok",false));
                    break;
                case "gate":
                    synchronized(this) {
                        if(talk.expired(now(),last) || talk.denied(j.optInt("press"),j.optInt("denied")))
                            interruptTalk(talk.id());
                    }
                    break;
                case "view":
                    var r=j.getJSONArray("rect");
                    ui.rect(r.getDouble(0),r.getDouble(1),r.getDouble(2));
                    break;
            }
        } catch (Exception e) {fail(tr("主机响应异常"));}
    }

    @Override public void onFailure(WebSocket ws,Throwable error,Response response) {
        String issue = error instanceof javax.net.ssl.SSLException ? tr("证书验证失败，请从 Mac 重新扫码") :
            error instanceof java.net.ConnectException ? tr("无法到达 Mac，请检查网络和主机端口") :
            tr("无法连接，请检查网络和 Mac 服务");
        android.util.Log.i("SkydiveMobile","transport: "+error.getClass().getSimpleName()
            +" cause="+(error.getCause()==null?"none":error.getCause().getClass().getSimpleName()));
        boolean forbidden=response!=null && (response.code()==403 || response.code()==401);
        if (pairing.headscale() && !(error instanceof javax.net.ssl.SSLException)) {
            issue=forbidden ? tr("请确认两端已用同一用户连入同一 Tailscale 或 Headscale 私网。")
                : tr("请在手机上连接 Tailscale，确认 Mac 主机已启动，私网内允许访问 TCP 8443。");
        } else if (forbidden) issue=tr("配对码已使用或设备不匹配");
        fail(issue,forbidden || error instanceof javax.net.ssl.SSLException);
    }
    @Override public void onClosing(WebSocket ws,int code,String reason) {
        if(code==4001 && ready) {locked(null,null,null);return;}
        ws.close(code,null);
        fail(code==1008?tr("设备未获授权，请重新扫码"):code==1013?tr("Mac 正忙"):
            code==4002?tr("网络超时，请在 Mac 选择「1280 · 省流」"):tr("Mac 已断开"),code==1008);
    }
    @Override public void onClosed(WebSocket ws,int code,String reason) {
        if(code==4001 && ready) locked(null,null,null);
        else fail(tr("连接已结束"),code==1008);
    }
    @Override public void size(int w,int h) {ui.size(w,h);}
    @Override public void frame() {
        if (first!=0) {first=0;ui.firstFrame();}
        frames.incrementAndGet();
    }
    @Override public void requestKey() {
        if (now()-lastKey>280) {lastKey=now();socket.send("{\"type\":\"key\"}");}
    }
    synchronized void view(double x,double y,double zoom) {
        cancelDrag();
        viewChanged=now();
        if (!closed) socket.send("{\"type\":\"view\",\"x\":"+x+",\"y\":"+y+",\"zoom\":"+zoom+"}");
    }
    synchronized int down() {
        int p=talk.begin(now(),last,hasFrame() && !mode.equals("off"));
        if(p==0)return 0;
        if(!socket.send("{\"type\":\"down\",\"press\":"+p+",\"beacon\":"+beacon+"}")) {
            talk.end();
            return 0;
        }
        new Thread(()->record(p),"PhoneMic").start();
        return p;
    }
    @SuppressLint("MissingPermission")
    private void record(int p) {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
        AudioRecord mic=null;
        try {
            int channel=AudioFormat.CHANNEL_IN_MONO,format=AudioFormat.ENCODING_PCM_16BIT;
            int min=AudioRecord.getMinBufferSize(48000,channel,format);
            if (min<=0) throw new IllegalStateException();
            mic=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,48000,channel,format,Math.max(min,3840));
            if (talk.id()!=p || closed) return;
            mic.startRecording();
            if (mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
            byte[] bytes=new byte[972];
            ByteBuffer header=ByteBuffer.wrap(bytes);
            int seq=0;
            while(!closed && talk.id()==p) {
                int n=mic.read(bytes,12,960,AudioRecord.READ_BLOCKING);
                if (n<=0) throw new IllegalStateException();
                if (n!=960 || socket.queueSize()>4096 || now()-last>350) continue;
                header.position(0);header.putInt(p).putInt(seq++).putInt(beacon);
                synchronized(this) {
                    if (talk.id()==p && !closed) socket.send(ByteString.of(bytes));
                }
            }
        } catch (RuntimeException ex) {
            interruptTalk(p);
        } finally {
            if (mic!=null) mic.release();
        }
    }
    private synchronized void interruptTalk(int id) {
        if(id==0 || id!=talk.id())return;
        release();
        ui.audioError(id);
    }
    synchronized void release() {
        int old=talk.end();
        if (old!=0) socket.send("{\"type\":\"up\",\"press\":"+old+"}");
    }
    private synchronized void locked(Boolean sharing,Boolean tailnet,String peer) {
        if(closed)return;
        closeTransport();
        ui.locked(sharing,tailnet,ready && pairing.matchesSavedDevice() ? pairing.origin : null,peer);
    }
    @Override public void fail(String reason) {fail(reason,false);}
    private synchronized void fail(String reason,boolean rejected) {
        if (closed) return;
        closeTransport();
        ui.finish(reason,rejected);
    }
    private void closeTransport() {
        cancelDrag();
        closed=true;
        release();
        timer.shutdownNow();
        pairing.close();
        decoder.close();
        if (socket!=null) {
            socket.send("{\"type\":\"close\"}");
            socket.close(1000,null);
        }
    }
}
