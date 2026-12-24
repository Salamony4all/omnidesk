package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;

import android.app.Dialog;
import android.view.*;
import android.widget.*;
import android.os.Handler;
import android.os.Looper;

/** Keeps Screen Sharing connected, read-only and idle during H.264 playback. */
final class MacLoginDialog {
    interface Events {
        void checkDesktop();
        void ended(String message);
    }
    private final MainActivity app;
    private final String origin,peer;
    private final Dialog dialog;
    private final LoginCanvas canvas;
    private final TextView status, switchHD;
    private android.app.AlertDialog warning;
    private final DesktopPipe pipe;
    private DesktopWatch watch;
    private final Events events;
    private final Handler main=new Handler(Looper.getMainLooper());
    private boolean closed,connected,checking,playing;
    // Up to 4 ordered chunks after sign-in (256 KiB total), including the
    // outstanding socket read. Each "next" acknowledges one delivered chunk.
    private boolean startedReading,reading;
    private int inFlight;
    private void pump(){
        if(!closed && startedReading && !reading && inFlight<(connected?4:1)){
            reading=true;
            pipe.read();
        }
    }
    private final Runnable timeout=()->end(tr("登录超时。请重新检查 Mac 屏幕共享。"));

    MacLoginDialog(MainActivity app,String origin,String peer,Events events) {
        this.peer=peer;
        this.app=app;this.origin=origin;this.events=events;
        String host=RemoteLogin.host(origin,true);
        if(host==null || !origin.equals(Pairing.saved(app))) throw new IllegalArgumentException();
        dialog=new Dialog(app,android.R.style.Theme_Material_NoActionBar){
            @Override public void cancel(){requestDisconnect();}
        };
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        var window=dialog.getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        CaptureSettings.apply(window,app.capture.allowed(CaptureSettings.Page.LOGIN));
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout content=app.box(true);
        content.setBackgroundColor(MainActivity.DARK);
        content.setOnApplyWindowInsetsListener((v,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                var safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            }
            return insets;
        });
        var top=app.box(false);
        top.setPadding(app.dp(14),app.dp(8),app.dp(12),app.dp(8));
        var titles=app.box(true);
        status=app.text(tr("Mac 用户登录"),16,MainActivity.MINT,true);
        titles.addView(status);
        var name=app.text(host,12,MainActivity.DIM,false);
        name.setMaxLines(2);
        titles.addView(name);
        app.grow(top,titles);
        switchHD=app.button(tr("切回高清"),false,v->canvasCheck());
        switchHD.setTextColor(MainActivity.MINT);
        switchHD.setVisibility(View.GONE);
        top.addView(switchHD);
        app.gap(top,6);
        top.addView(app.button(tr("断开"),false,v->requestDisconnect()));
        content.addView(top,MainActivity.MATCH,MainActivity.WRAP);
        canvas=new LoginCanvas(app,this::event);
        content.addView(canvas,new LinearLayout.LayoutParams(-1,0,1));
        dialog.setContentView(content);
        dialog.setCanceledOnTouchOutside(false);
        pipe=new DesktopPipe(msg->main.post(()->{
            if(closed)return;
            if(msg.equals("open")){
                main.removeCallbacks(timeout);main.postDelayed(timeout,120000);
            }
            if(msg.startsWith("data:")){
                reading=false;
                inFlight++;
            }
            canvas.deliver(msg);
            pump();
        }),()->main.post(()->end(tr("屏幕共享连接中断，请检查 Tailscale 和 Mac 设置。"))));
    }

    void open(){
        dialog.show();
        dialog.getWindow().setLayout(-1,-1);
        main.postDelayed(timeout,16000);
        try {canvas.load();} catch(Exception e) {end(tr("无法载入登录组件，可使用外部查看器。"));}
    }

    private void event(String message) {
        if(closed)return;
        if(message.startsWith("data:")){
            pipe.write(message.substring(5));return;
        }
        switch(message) {
            case "ready":
                if(!origin.equals(Pairing.saved(app))){end(tr("配对已变更"));return;}
                if(watch!=null){end(tr("请重新确认 Mac 连接。"));return;}
                try {
                    watch=new DesktopWatch(app,origin,peer,canvas::deliver,()->{if(!closed)pipe.open(origin,peer);},
                        ()->end(tr("Mac 登录授权已断开，请确认主机已更新并重新连接。")));
                } catch(RuntimeException e){end(tr("请重新检查 Mac 配对和主机状态。"));}
                break;
            case "next":
                if(!startedReading)startedReading=true;
                else if(inFlight>0)inFlight--;
                else {end(tr("登录组件异常"));return;}
                pump();
                break;
            case "authenticated":
                connected=true;
                pump();
                status.setText(tr("解锁后自动切回高清"));
                switchHD.setVisibility(View.VISIBLE);
                main.removeCallbacks(timeout);
                main.postDelayed(timeout,300000);
                break;
            case "resume":
                if(!connected||checking||playing)return;
                checking=true;
                hideWarning();
                switchHD.setEnabled(false);
                status.setText(tr("正在检查 Mac 桌面…"));
                status.setOnClickListener(null);
                status.setClickable(false);
                events.checkDesktop();break;
            case "closed":end(tr("屏幕共享已结束"));break;
            case "viewerTimeout":end(tr("登录页加载超时，请点「检查并重连」后重试。"));break;
            case "unsupported":end(tr("Mac 屏幕共享未提供兼容的账户认证方式。请检查共享设置与 Mac 用户权限。"));break;
            case "failure":end(tr("登录未完成。请确认 Mac 账户和共享权限。"));break;
            default:end(tr("登录组件异常"));
        }
    }

    private void canvasCheck(){
        if(connected && !playing && !checking && !closed)canvas.deliver("check");
    }

    private void hideWarning(){
        if(warning!=null){warning.dismiss();warning=null;}
    }

    void requestDisconnect(){
        if(closed || warning!=null)return;
        if(!connected){end(tr("已取消登录"));return;}
        var builder=new android.app.AlertDialog.Builder(app)
            .setTitle(tr("断开后 Mac 可能重新锁屏"))
            .setMessage(playing ? tr("当前高清画面需要保留屏幕共享连接。断开将同时结束观看。") :
                tr("登录完成后将自动切回高清并保留共享连接。如需继续观看，请保留连接。"))
            .setNegativeButton(tr("断开会话"),(d,i)->end(tr("已断开，Mac 可能已重新锁屏。")))
            .setOnDismissListener(d->warning=null);
        if(playing || checking)builder.setPositiveButton(tr("保持连接"),null);
        else builder.setPositiveButton(tr("切回高清"),(d,i)->canvasCheck()).setNeutralButton(tr("继续登录"),null);
        warning=builder.show();
    }

    boolean matches(String host,String address){return origin.equals(host) && peer.equals(address);}
    boolean checking(){return checking && !closed;}
    void firstFrame(){
        if(!checking())return;
        checking=false;
        playing=true;
        hideWarning();
        main.removeCallbacks(timeout);
        canvas.deliver("hide");
        dialog.hide();
        app.toast(tr("已切回高清。断开或切到后台可能使 Mac 重新锁屏。"));
    }

    void showAgain(String message){
        if(!checking())return;
        checking=false;
        app.explain(status,message,"sharing");
        switchHD.setEnabled(true);
        canvas.deliver("show");
    }

    private void end(String text){
        if(closed)return;
        close();
        events.ended(text);
    }
    void close(){
        if(closed)return;
        closed=true;
        hideWarning();
        main.removeCallbacksAndMessages(null);
        if(watch!=null)watch.close();
        pipe.close();
        dialog.dismiss();
        ViewParent parent=canvas.getParent();
        if(parent instanceof ViewGroup)((ViewGroup)parent).removeView(canvas);
        canvas.dispose();
    }
}
