package io.github.kisara115522.diverelay;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** Runs only in the test APK. A memory-only transport, no sockets, real accounts or clipboard. */
public final class LoginInstrument extends Instrumentation {
    private final LinkedBlockingQueue<String> replies=new LinkedBlockingQueue<>();
    private LoginCanvas canvas;
    private MainActivity app;
    private boolean player,previews;
    @Override public void onCreate(Bundle b){super.onCreate(b);previews=b!=null && "true".equals(b.getString("previews"));player=b!=null && "true".equals(b.getString("player"));start();}
    private void check(boolean ok,String why){if(!ok)throw new AssertionError(why);}
    private void send(String raw){runOnMainSync(()->canvas.deliver(raw));}
    private void send(byte[] bytes){send("data:"+Base64.encodeToString(bytes,Base64.NO_WRAP));}
    private String read() throws Exception {
        String value=replies.poll(8,TimeUnit.SECONDS);
        check(value!=null,"message timeout");
        return value;
    }
    private String eval(String js) throws Exception {
        LinkedBlockingQueue<String> result=new LinkedBlockingQueue<>();
        runOnMainSync(()->canvas.evaluateJavascript(js,result::add));
        return result.poll(4,TimeUnit.SECONDS);
    }
    private void load(String version) throws Exception {
        replies.clear();
        runOnMainSync(()->{
            canvas=new LoginCanvas(app,replies::add);
            app.root.addView(canvas,-1,-1);
            canvas.setWebChromeClient(new android.webkit.WebChromeClient(){
                @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage msg){
                    if (msg.messageLevel()==android.webkit.ConsoleMessage.MessageLevel.ERROR)
                        replies.add("ERROR "+msg.message().substring(0,Math.min(120,msg.message().length())));
                    return true;
                }
            });
            try {canvas.load();} catch(Exception ignored){replies.add("loadError");}
        });
        String boot=read();
        check("ready".equals(boot),"offline bootstrap "+boot+" "+eval("[isSecureContext,document.readyState,typeof window.SkyVNC,location.origin,document.URL,document.title]"));
        check("true".equals(eval("window.isSecureContext && !!crypto.subtle")),"WebCrypto unavailable");
        String expected=Language.english()?"Sign In":"登录 Mac";
        check("true".equals(eval("document.getElementById('submit').textContent==='"+expected+"'")),"localized sign-in");
        send("open");
        check("next".equals(read()),"initial receive");
        send(version.getBytes(StandardCharsets.US_ASCII));
        check(read().equals("data:UkZCIDAwMy4wMDgK"),"version response");
        check("next".equals(read()),"read security list");
    }
    private void dispose(){
        runOnMainSync(()->{
            if(canvas!=null) {app.root.removeView(canvas);canvas.dispose();canvas=null;}
        });
    }
    private void waitFor(String kind) throws Exception {
        for(int i=0;i<24;i++){
            String value=read();
            if(value.equals(kind))return;
            check(value.startsWith("data:") || value.equals("next"),"unexpected viewer transition");
        }
        throw new AssertionError("expected "+kind);
    }

    private void syntheticDesktop() throws Exception {
        // Memory-only test fixture. The peer discards all output, there is no
        // network connection, real account, or password validation.
        java.security.KeyPairGenerator g=java.security.KeyPairGenerator.getInstance("DH");
        g.initialize(1024);
        var pub=(javax.crypto.interfaces.DHPublicKey)g.generateKeyPair().getPublic();
        var params=pub.getParams();
        java.nio.ByteBuffer fixture=java.nio.ByteBuffer.allocate(260);
        fixture.putShort(params.getG().shortValue()).putShort((short)128);
        for(var n:new java.math.BigInteger[]{params.getP(),pub.getY()}){
            byte[] b=n.toByteArray();
            int size=Math.min(128,b.length);
            fixture.position(fixture.position()+128-size);
            fixture.put(b,b.length-size,size);
        }
        send(fixture.array());
        waitFor("next");
        check("true".equals(eval("document.getElementById('account').value='sample';"+
            "document.getElementById('pass').value='test-only';"+
            "document.getElementById('submit').click(); document.getElementById('pass').value===''")),
            "form was not cleared");
        check(read().startsWith("data:"),"expected library output");
        send(new byte[4]);
        waitFor("next");
        byte[] name="Synthetic".getBytes(StandardCharsets.US_ASCII);
        java.nio.ByteBuffer init=java.nio.ByteBuffer.allocate(24+name.length);
        init.putShort((short)16).putShort((short)16).putInt(0x20180001);
        init.putShort((short)255).putShort((short)255).putShort((short)255);
        init.put(new byte[]{16,8,0,0,0,0}).putInt(name.length).put(name);
        send("status:{\"locked\":true,\"displays\":[[8,0,8,16],[0,0,8,16]]}");
        send(init.array());
        waitFor("authenticated");
        waitFor("next");
        check("true".equals(eval("!document.getElementById('desktop').hidden")),"desktop not visible");
        check("8".equals(eval("document.querySelector('#display canvas').width")),"selected monitor width");
        eval("document.getElementById('screen').click();document.getElementById('screen').click()");
        check("16".equals(eval("document.querySelector('#display canvas').width")),"full desktop");
        for(int width:new int[]{8,16}){
            String refresh=read();
            check(refresh.startsWith("data:"),"missing selected-monitor refresh");
            byte[] request=Base64.decode(refresh.substring(5),Base64.NO_WRAP);
            check(java.util.Arrays.equals(request,new byte[]{3,0,0,0,0,0,0,(byte)width,0,16}),"refresh bounds");
        }
        check(replies.poll(1450,TimeUnit.MILLISECONDS)==null,"HD check before unlock");
        send("status:{\"locked\":false}");
        waitFor("resume");
        send("status:{\"locked\":false}");
        check(replies.poll(200,TimeUnit.MILLISECONDS)==null,"duplicate automatic handoff");
        send("show");
        check(read().startsWith("data:"),"no repaint after failed handoff");
        eval("document.getElementById('resume').click()");
        waitFor("resume");
        send("hide");
    }
    private void verify() throws Exception {
        for (byte type:new byte[]{1,2}) {
            load("RFB 003.008\n");
            send(new byte[]{1,type});
            check("unsupported".equals(read()),"weak security was accepted");
            dispose();
        }
        load("RFB 003.008\n");
        send(new byte[]{3,1,2,30});
        check("data:Hg==".equals(read()),"Apple authentication not selected after legacy offers");
        dispose();
        load("RFB 003.889\n");
        send(new byte[]{4,30,33,36,35});
        check("data:Hg==".equals(read()),"Apple authentication not selected");
        check("next".equals(read()),"client stopped");
        check("true".equals(eval("!document.getElementById('login').hidden && document.getElementById('pass').type==='password'")),
            "missing local account prompt");
        check(replies.poll(250,TimeUnit.MILLISECONDS)==null,"sent without confirmation");
        syntheticDesktop();
        send("close");
        check("closed".equals(read()),"explicit close");
        dispose();
    }
    private void awaitUi(java.util.function.BooleanSupplier done,String message) throws Exception {
        for(int n=0;n<100;n++){
            boolean[] passed={false};
            runOnMainSync(()->passed[0]=done.getAsBoolean());
            if(passed[0])return;
            Thread.sleep(100);
        }
        throw new AssertionError(message);
    }
    // Test-only loopback fixture, in a disposable emulator with no user pairing.
    private boolean secure(){
        return (app.getWindow().getAttributes().flags & android.view.WindowManager.LayoutParams.FLAG_SECURE)!=0;
    }
    private void takePreview(String name)throws Exception{
        if(!previews)return;
        android.graphics.Bitmap bmp=getUiAutomation().takeScreenshot();
        try(var output=app.openFileOutput(name+".png",0)){
            bmp.compress(android.graphics.Bitmap.CompressFormat.PNG,100,output);
        }finally{bmp.recycle();}
    }
    private void verifyPlayer() throws Exception {
        check(android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.MODEL.contains("sdk"),"emulator only");
        if("http://127.0.0.1:18861".equals(Pairing.saved(app)))
            runOnMainSync(()->{Pairing.forget(app);app.showHome("");});
        check(Pairing.saved(app).isEmpty(),"use a fresh emulator without a saved host");
        try(var file=app.getAssets().open("guide/steps.json");
            var scanner=new java.util.Scanner(file,"UTF-8")){
            var steps=new org.json.JSONArray(scanner.useDelimiter("\\A").next());
            check(steps.length()==9,"offline guide");
            for(int i=0;i<steps.length();i++){
                String name=steps.getJSONObject(i).getString("image");
                try(var image=app.getAssets().open("guide/"+name+".png")){
                    var bounds=new android.graphics.BitmapFactory.Options();
                    bounds.inJustDecodeBounds=true;
                    android.graphics.BitmapFactory.decodeStream(image,null,bounds);
                    check(bounds.outWidth>0 && bounds.outHeight>0,"guide picture "+name);
                }
            }
        }
        runOnMainSync(()->app.capture.save(false,true,false));
        CaptureSettings saved=new CaptureSettings(app);
        check(saved.allowed(CaptureSettings.Page.DESKTOP) && !saved.allowed(CaptureSettings.Page.HOME)
            && !saved.allowed(CaptureSettings.Page.LOGIN),"independent capture preferences");
        String code="/#"+"x".repeat(32);
        android.view.View landing=app.landing;
        runOnMainSync(()->app.connect("http://127.0.0.1:18862"+code));
        awaitUi(()->!app.connecting && app.link==null,"offline timeout");
        check(app.landing==landing && landing.isShown() && !app.live,"offline player flash");
        runOnMainSync(()->app.connect("http://127.0.0.1:18861"+code));
        awaitUi(()->app.live && app.talk.isEnabled(),"no decoded frame");
        check(!secure(),"desktop capture permission");
        awaitUi(()->app.surface.getHeight()>0 && app.surface.getBottom()<app.talk.getTop(),"mic covered portrait desktop");
        awaitUi(()->app.talk.isShown() && app.talk.getWidth()>0,"voice button in portrait");
        check(Math.abs(app.talk.getX()+app.talk.getWidth()/2f-app.root.getWidth()/2f)<3,"portrait center");
        runOnMainSync(()->{
            app.switchVoiceMode();
            check(!app.liveMic && app.heldPress==0,"meter cannot start live audio");
            app.audio="blackhole";app.switchVoiceMode();
            check(app.liveMic && app.heldPress==0,"select live mode muted");
            app.switchVoiceMode();app.audio="meter";app.styleTalk();
            check(!app.liveMic && app.heldPress==0,"switch back muted");
        });
        takePreview("portrait");
        runOnMainSync(()->app.rotate.performClick());
        awaitUi(()->app.floating && !app.chrome && app.talk.isShown() && !app.top.isShown()
            && !app.bottom.isShown() && app.talk.getWidth()>0,"landscape controls");
        check(Math.abs(app.talk.getX()+app.talk.getWidth()/2f-app.root.getWidth()/2f)<3,"horizontal center");
        int gap=app.root.getHeight()-app.talk.getBottom();
        check(gap>=app.dp(16) && gap<=app.dp(80),"bottom safe area");
        awaitUi(()->app.surface.getBottom()<app.talk.getTop(),"mic covered landscape desktop");
        final int videoHeight=app.surface.getHeight();
        runOnMainSync(()->{
            app.heldPress=17;
            app.styleTalk();
            check(app.surface.getBottom()<app.talk.getTop(),"active mic overlaps video");
            app.new Listener(app.screenId).status("meter",30,16384,true);
        });
        awaitUi(()->app.talk.getText().toString().contains("%"),"level missing from meter button");
        runOnMainSync(()->{
            app.release();
            check(app.surface.getHeight()==videoHeight,"video moved on mute");
        });
        runOnMainSync(()->app.bars(true,false));
        awaitUi(()->app.bottom.isShown() && (app.bottom.getRight()<app.talk.getLeft()
            || app.bottom.getBottom()<app.talk.getTop()),"toolbar covers talk");
        runOnMainSync(()->app.bars(false,false));
        awaitUi(()->app.talk.isShown() && !app.chrome,"talk hidden with HUD");
        runOnMainSync(()->app.bars(true,false));
        waitForIdleSync();
        takePreview("wide");
        var original=app.surface;
        runOnMainSync(()->app.link.fail("网络超时"));
        awaitUi(()->app.offline!=null && app.reconnectButton.isShown(),"missing reconnect");
        check(!app.liveMic && app.heldPress==0,"no mic left open");
        check(!secure(),"pause keeps desktop preference");
        runOnMainSync(()->app.connectionIssue.performClick());
        awaitUi(()->app.guideWindow!=null && app.guideWindow.isShowing() &&
            app.guideWindow.getWindow().getDecorView().findViewWithTag("guide:offline")!=null,
            "connection error did not open offline help");
        runOnMainSync(()->app.guideWindow.dismiss());
        awaitUi(()->app.guideWindow==null && app.offline!=null && app.surface==original,"help lost paused desktop");
        check(app.wide() && app.link==null && app.heldPress==0 && !app.controlling
            && app.surface==original && original.isShown() && !app.landing.isShown(),"player lost on interruption");
        runOnMainSync(()->app.reconnectButton.performClick());
        awaitUi(()->app.offline==null && app.live && app.talk.isEnabled(),"in-place resume");
        check(app.wide() && app.surface==original && app.floating,"landscape lost after retry");
        runOnMainSync(()->app.link.fail("网络超时"));
        awaitUi(()->app.offline!=null && app.returnHome.isShown(),"second interruption");
        runOnMainSync(()->app.returnHome.performClick());
        awaitUi(()->!app.live && !app.wide() && app.landing.isShown(),"exit frozen player");
        check(secure(),"protect paired home");
        runOnMainSync(()->{app.capture.save(true,false,false);app.connect(null);});
        awaitUi(()->app.live,"resume from home");
        check(secure(),"protect desktop independently");
        runOnMainSync(()->app.disconnect("test"));
        awaitUi(()->!app.live && !app.wide() && app.landing.isShown(),"portrait after disconnect");
        check(!secure(),"allow paired home");
        runOnMainSync(()->app.capture.save(false,false,false));
        runOnMainSync(()->{Pairing.forget(app);app.showHome("");});
        check(Pairing.prefs(app).edit().commit(),"wait for test pairing cleanup");
    }
    private void verifyDirectPairing(){
        String token="x".repeat(32);
        String pin="a1".repeat(32);
        for(String addr:new String[]{"100.64.0.1","100.127.255.254"}){
            String link="https://"+addr+":8443/#"+token;
            Pairing direct=new Pairing(app,link+"."+pin);
            check(direct.headscale() && direct.pin.equals(pin),"direct pin");
            check(RemoteLogin.host(direct.origin,true)==null,"direct login stays disabled");
            try {new Pairing(app,link);throw new AssertionError("missing fingerprint");}
            catch(IllegalArgumentException expected){}
        }
        for(String addr:new String[]{"100.63.255.255","100.128.0.1","100.064.0.2","203.0.113.10","127.0.0.1"}){
            check(!LanIdentity.isPrivateHost(addr),"invalid pinned address");
        }
        check(!new Pairing(app,"https://192.168.0.2:8443/#"+token+"."+pin).headscale(),"LAN mode");
    }
    @Override public void onStart(){
        Bundle result=new Bundle();
        try {
            Intent start=new Intent(getTargetContext(),MainActivity.class);
            start.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            app=(MainActivity)startActivitySync(start);
            verifyDirectPairing();
            if(player){
                verifyPlayer();
                result.putString("player","PASS capture preferences, direct pairing, centered voice, mode switch, freeze, reconnect, exit");
                finish(Activity.RESULT_OK,result);
                return;
            }
            String initial=Language.selection(app);
            try {
                for(String language:new String[]{"en","zh"}){
                    runOnMainSync(()->Language.select(app,language));
                    String label=language.equals("en")?"Scan QR Code":"扫描配对码";
                    check(label.equals(Language.tr("扫描配对码")),"native locale");
                    check("pair".equals(Language.guideTopic(Language.tr("无效的配对链接"),null)),"pair lookup");
                    check("sound".equals(Language.guideTopic(Language.tr("语音已暂停，请检查连接和麦克风权限。"),null)),"mic lookup");
                    runOnMainSync(()->{
                        app.confirmHost("invalid");
                        app.help.performClick();
                    });
                    awaitUi(()->app.guideWindow!=null && app.guideWindow.getWindow().getDecorView()
                        .findViewWithTag("guide:pair")!=null,"pairing guide not focused");
                    runOnMainSync(()->app.guideWindow.dismiss());
                    awaitUi(()->app.guideWindow==null,"guide did not dismiss");
                    verify();
                }
            } finally {runOnMainSync(()->Language.select(app,initial));}
            result.putString("login","PASS both languages, offline page, ARD-only, explicit consent, simulated desktop, display handoff, teardown");
            finish(Activity.RESULT_OK,result);
        }catch(Throwable t){
            dispose();
            result.putString("login","FAIL "+(t instanceof AssertionError?t.getMessage():t.getClass().getSimpleName()));
            finish(Activity.RESULT_CANCELED,result);
        }
    }
}
