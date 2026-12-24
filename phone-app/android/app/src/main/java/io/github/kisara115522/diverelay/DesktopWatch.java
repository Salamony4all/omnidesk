package io.github.kisara115522.diverelay;

import android.os.Handler;
import android.os.Looper;
import okhttp3.*;
import org.json.JSONObject;

/** Separate pairing check for the lifetime of an in-app Screen Sharing session.
 * Only signed challenges and numbered status receipts travel over this socket. */
final class DesktopWatch extends WebSocketListener {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final Runnable ready,failed;
    private final Pairing device;
    private final java.util.function.Consumer<String> state;
    private final String peer;
    private final WebSocket socket;
    private boolean challenged;
    private long sequence;
    private boolean closed;
    private final Runnable timeout=this::lost;

    DesktopWatch(MainActivity app,String origin,String peer,java.util.function.Consumer<String> state,Runnable ready,Runnable failed) {
        this.state=state;
        this.peer=peer;
        this.ready=ready;
        this.failed=failed;
        device=new Pairing(app,null);
        if(!device.matchesSavedDevice() || !device.origin.equals(origin) || RemoteLogin.host(origin,true)==null)
            throw new IllegalStateException();
        Request request=new Request.Builder().url(origin+"/desktop-status").header("Origin",origin).build();
        socket=Link.HTTP.newWebSocket(request,this);
        main.postDelayed(timeout,10000);
    }

    private void lost(){
        if(closed)return;
        close();
        failed.run();
    }

    void close(){
        if(closed)return;
        closed=true;
        main.removeCallbacksAndMessages(null);
        socket.cancel();
        device.close();
    }

    @Override public void onOpen(WebSocket ws,Response response){
        main.post(()->{
            if(closed)return;
            try {if(!ws.send(device.hello()))lost();}
            catch(Exception e){lost();}
        });
    }

    @Override public void onMessage(WebSocket ws,String text){
        long received=Link.now();
        main.post(()->{
            if(closed)return;
            try {
                if(text.length()>1024 || Link.now()-received>4000 || !device.matchesSavedDevice()){lost();return;}
                var status=new JSONObject(text);
                if(!challenged && status.getString("type").equals("challenge")){
                    challenged=true;
                    if(!ws.send(device.sign(status.getString("nonce"))))lost();
                    return;
                }
                if(!challenged || !status.getString("type").equals("desktop")
                    || !peer.equals(status.getString("tailnetIPv4"))
                    || status.getLong("sequence")!=sequence+1){lost();return;}
                if(!ws.send("ack:"+(++sequence))){lost();return;}
                main.removeCallbacks(timeout);
                main.postDelayed(timeout,4000);
                if(status.opt("locked") instanceof Boolean){
                    var update=new JSONObject().put("locked",status.getBoolean("locked"));
                    if(status.optJSONArray("displays")!=null)update.put("displays",status.getJSONArray("displays"));
                    if(status.optJSONArray("pixelDisplays")!=null)update.put("pixelDisplays",status.getJSONArray("pixelDisplays"));
                    state.accept("status:"+update);
                }
                if(sequence==1)ready.run();
            }catch(Exception e){lost();}
        });
    }

    @Override public void onMessage(WebSocket ws,okio.ByteString bytes){main.post(this::lost);}
    @Override public void onFailure(WebSocket ws,Throwable t,Response r){main.post(this::lost);}
    @Override public void onClosing(WebSocket ws,int code,String reason){main.post(this::lost);}
    @Override public void onClosed(WebSocket ws,int code,String reason){main.post(this::lost);}
}
