package io.github.kisara115522.diverelay;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.*;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.function.Consumer;

/** Single offline, non-navigable page. There is no JavaScript interface to the app.
 * Only an origin-bound MessagePort carrying bytes and enumerated UI events. */
final class LoginCanvas extends WebView {
    private static final Uri LOCAL=Uri.parse("https://skydive.invalid");
    private static final String PAGE=LOCAL+"/viewer";
    private volatile byte[] document;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final Consumer<String> receiver;
    private WebMessagePort port;
    private boolean disposed;

    @SuppressLint("SetJavaScriptEnabled")
    LoginCanvas(Context context, Consumer<String> receiver) {
        super(context);
        this.receiver=receiver;
        setBackgroundColor(Color.rgb(11,17,19));
        setSaveEnabled(false);
        setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        setFilterTouchesWhenObscured(true);
        setLongClickable(false);
        setOnLongClickListener(v->true);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s=getSettings();
        s.setAllowContentAccess(false);
        s.setAllowFileAccess(false);
        s.setBlockNetworkLoads(true);
        s.setDomStorageEnabled(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setGeolocationEnabled(false);
        s.setJavaScriptEnabled(true);
        setWebChromeClient(new WebChromeClient(){
            @Override public boolean onConsoleMessage(ConsoleMessage m) {return true;}
            @Override public void onPermissionRequest(PermissionRequest r){r.deny();}
        });
        setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req){
                byte[] body=document;
                if(req.isForMainFrame() && "GET".equals(req.getMethod()) && PAGE.equals(req.getUrl().toString()) && body!=null) {
                    document=null;
                    return new WebResourceResponse("text/html","UTF-8",200,"OK",
                        java.util.Map.of("Cache-Control","no-store","Referrer-Policy","no-referrer"),
                        new ByteArrayInputStream(body));
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,
                        new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v,String url){
                if(!disposed && port==null && PAGE.equals(url)) attachWhenReady(0);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if(!disposed) main.post(()->receiver.accept("failure"));
                return true;
            }
        });
    }

    void load() throws IOException {
        try(var stream=getContext().getAssets().open("Viewer.html");
            var output=new ByteArrayOutputStream()){
            byte[] part=new byte[8192];
            for(int n;(n=stream.read(part))!=-1;)output.write(part,0,n);
            document=output.toByteArray();
            loadUrl(PAGE);
        }
    }

    private void attachWhenReady(int attempt) {
        if(disposed||port!=null)return;
        evaluateJavascript("window.SkyVNCAndroidReady === true",state->{
            if(disposed||port!=null)return;
            if (!"true".equals(state)){
                if(attempt>=80)receiver.accept("viewerTimeout");
                else main.postDelayed(()->attachWhenReady(attempt+1),75);
                return;
            }
            WebMessagePort[] pair=createWebMessageChannel();
            port=pair[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                @Override public void onMessage(WebMessagePort p,WebMessage msg) {
                    if(disposed || p!=port || msg.getData()==null)return;
                    if("ready".equals(msg.getData()))deliver(Language.english()?"language:en":"language:zh");
                    receiver.accept(msg.getData());
                }
            });
            postWebMessage(new WebMessage("skydive-port",new WebMessagePort[]{pair[1]}),LOCAL);
        });
    }

    void deliver(String message) {
        if(!disposed && port!=null)port.postMessage(new WebMessage(message));
    }
    void dispose() {
        if(disposed)return;
        disposed=true;
        main.removeCallbacksAndMessages(null);
        if(port!=null){port.close();port=null;}
        clearFocus();
        destroy();
    }
}
