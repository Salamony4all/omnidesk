package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;

import android.Manifest;
import android.content.Intent;
import android.provider.MediaStore;
import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import java.util.Locale;

public final class MainActivity extends Activity {
    static final int MINT=0xff83f1c6, DARK=0xff0b1113, WHITE=0xfff2f8fa, DIM=0xff99afb6;
    static final int MATCH=-1, WRAP=-2;
    final Handler ui=new Handler(Looper.getMainLooper());
    CaptureSettings capture;
    FrameLayout root;
    LinearLayout home,top,bottom,actions;
    ScrollView landing;
    TextView connectButton;
    boolean connecting,homeKnown,homeLocked;
    SurfaceView surface;
    FrameLayout offline;
    TextView reconnectButton,returnHome,connectionIssue;
    TextView help,status,details,talk,rotate,modeText,operate,autoRotate,leave,fit,voiceMode;
    View topShade,bottomShade;
    boolean liveMic,compactControls;
    private boolean showMenu;
    boolean controlling;
    private PointerOverlay pointer;
    void cancelPointer(){
        if(pointer!=null)pointer.cancel();
    }
    private void removePointer(){
        if(pointer==null)return;
        pointer.cancel();
        root.removeView(pointer);
        pointer=null;
    }
    Link link;
    MacLoginDialog desktop;
    String verifiedOrigin,verifiedPeer;
    long lockedAt;
    int width=16,height=10;
    boolean chrome=true,live,floating;
    int heldPress;
    int screenId,retries;
    boolean foreground,wantsConnection;
    final RemoteLogin.ReturnCheck loginReturn=new RemoteLogin.ReturnCheck();
    boolean lockNotice;
    boolean loginRequested;
    boolean checkOnce;
    Boolean screenSharing,tailnet;
    final Runnable retry=()->{if(wantsConnection && foreground && !live && !connecting)connect(null);};
    void cancelRetry(){wantsConnection=false;retries=0;ui.removeCallbacks(retry);}
    void scheduleRetry(){
        if(!foreground || !wantsConnection || live || connecting || retries>=5 || Pairing.saved(this).isEmpty())return;
        ui.removeCallbacks(retry);
        int delay=Math.min(16,1<<retries++);
        retryHint.setVisibility(View.VISIBLE);
        retryHint.setText(tr("等待 ")+delay+tr(" 秒后重连 · 取消"));
        ui.postDelayed(retry,delay*1000L);
    }
    double x=.5,y=.5,z=1;
    long lastView;
    String audio="off";
    final Runnable hide=()->{if(live&&link!=null&&(wide() || heldPress!=0)&&(heldPress==0||liveMic))bars(false);};
    final Runnable finalView=()->{if(link!=null) link.view(x,y,z);};

    int dp(int v){return Math.round(v*getResources().getDisplayMetrics().density);}
    boolean wide(){return root.getWidth()>root.getHeight();}
    GradientDrawable bg(int color,int r) {
        GradientDrawable d=new GradientDrawable();
        d.setColor(color);d.setCornerRadius(dp(r));return d;
    }
    LinearLayout box(boolean column) {
        LinearLayout l=new LinearLayout(this);
        l.setGravity(Gravity.CENTER_VERTICAL);
        l.setOrientation(column?LinearLayout.VERTICAL:LinearLayout.HORIZONTAL);
        return l;
    }
    TextView text(String label,int sp,int color,boolean bold) {
        TextView v=new TextView(this);
        v.setText(label);v.setTextColor(color);v.setTextSize(sp);
        v.setTypeface(Typeface.create(bold?"sans-serif-medium":"sans-serif",Typeface.NORMAL));
        v.setIncludeFontPadding(false);
        return v;
    }
    TextView button(String label,boolean main,View.OnClickListener action) {
        TextView b=text(label,main?16:14,main?DARK:WHITE,true);
        b.setGravity(Gravity.CENTER);
        b.setMaxLines(1);
        b.setAutoSizeTextTypeUniformWithConfiguration(11,main?16:14,1,android.util.TypedValue.COMPLEX_UNIT_SP);
        var ripple=new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(main?0x33112a22:0x22ffffff),bg(main?MINT:0xee20292d,16),null);
        b.setBackground(ripple);
        b.setPadding(dp(14),dp(10),dp(14),dp(10));
        b.setMinHeight(dp(main?54:44));
        b.setOnClickListener(action);
        b.setFocusable(true);
        return b;
    }
    LinearLayout.LayoutParams lp(int w,int h,int top) {
        var p=new LinearLayout.LayoutParams(w,h);p.topMargin=dp(top);return p;
    }
    void gap(LinearLayout l,int size) {l.addView(new Space(this),dp(size),1);}
    void grow(LinearLayout l,View v) {l.addView(v,new LinearLayout.LayoutParams(0,WRAP,1));}
    android.app.Dialog guideWindow;
    private View playerIssue;
    private TextView retryHint;
    void openGuide(String topic){
        if(isDestroyed() || isFinishing() || guideWindow!=null)return;
        if(!live && offline==null)cancelRetry();
        cancelPointer();
        release();
        clearIssue();
        if(retryHint!=null)retryHint.setVisibility(View.GONE);
        try {new SetupGuide(this).open(topic);}
        catch(Exception ex){
            guideWindow=null;
            new android.app.AlertDialog.Builder(this)
                .setMessage(tr("指南加载失败，请使用在线图文教程。"))
                .setPositiveButton(tr("在线图文教程"),(dialog,i)->onlineGuide())
                .setNegativeButton(tr("关闭"),null).show();
        }
    }
    void onlineGuide(){
        String page=Language.english()?"GETTING_STARTED.en.md":"GETTING_STARTED.md";
        String url="https://github.com/kisara115522/Skydive-Mobile/blob/main/"+page;
        try{startActivity(new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(url)));}
        catch(android.content.ActivityNotFoundException e){toast(tr("请在浏览器打开 ")+url);}
    }
    void toast(String msg){Toast.makeText(this,msg,Toast.LENGTH_SHORT).show();}
    void explain(TextView view,String message,String fallback){
        String topic=Language.guideTopic(message,fallback);
        view.setText(message+"\n"+tr("查看图文教程")+"  ›");
        view.setTextColor(MINT);
        view.setMinHeight(dp(44));
        view.setOnClickListener(v->openGuide(topic));
        view.setFocusable(true);
    }
    void clearIssue(){
        if(playerIssue!=null){
            root.removeView(playerIssue);
            playerIssue=null;
        }
    }
    void problem(String message,String topic){
        if(offline!=null){explain(connectionIssue,message,topic);return;}
        if(!live){explain(help,message,topic);return;}
        clearIssue();
        var tip=text("",14,MINT,true);
        LinearLayout banner=box(false);
        playerIssue=banner;
        banner.setBackground(bg(0xf0112227,16));
        tip.setGravity(Gravity.CENTER_VERTICAL);
        tip.setPadding(dp(14),dp(9),0,dp(9));
        grow(banner,tip);
        TextView dismiss=button("×",false,v->clearIssue());
        dismiss.setPadding(0,0,0,0);
        dismiss.setBackgroundColor(Color.TRANSPARENT);
        dismiss.setContentDescription(tr("关闭"));
        banner.addView(dismiss,dp(48),dp(48));
        explain(tip,message,topic);
        int room=Math.max(dp(160),root.getWidth()-dp(48));
        var layout=new FrameLayout.LayoutParams(Math.min(room,dp(430)),WRAP,Gravity.TOP|Gravity.CENTER_HORIZONTAL);
        layout.topMargin=top.getTop()+dp(51);
        root.addView(banner,layout);
        tip.announceForAccessibility(tip.getText());
        banner.postDelayed(()->{if(playerIssue==banner)clearIssue();},10000);
    }
    void homeInfo(String message){
        String topic=Language.guideTopic(message,null);
        if(topic!=null){explain(help,message,topic);return;}
        help.setOnClickListener(null);
        help.setClickable(false);
        help.setFocusable(false);
        help.setTextColor(DIM);
        help.setText(message.isEmpty()?tr("麦克风默认关闭，可切换按键语音和实时语音"):message);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        capture=new CaptureSettings(this);
        Language.initialize(this);
        getWindow().setNavigationBarColor(DARK);
        root=new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if(live && (r-l!=or-ol || b-t!=ob-ot)){
                layoutVideo();
            }
        });
        setContentView(root);
        showHome("");
    }
    void immersive(boolean enabled) {
        if(Build.VERSION.SDK_INT>=30) {
            WindowInsetsController c=getWindow().getInsetsController();
            if(c==null)return;
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if(enabled)c.hide(WindowInsets.Type.systemBars());else c.show(WindowInsets.Type.systemBars());
        } else {
            root.setSystemUiVisibility(enabled?View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|
                View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY:0);
        }
    }
    void showHome(String error) {
        removePointer();
        ++screenId;
        loginRequested=false;live=false;heldPress=0;controlling=false;audio="off";width=16;height=10;
        ui.removeCallbacks(hide);ui.removeCallbacks(finalView);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        immersive(false);
        boolean known=!Pairing.saved(this).isEmpty();
        boolean reuse=offline==null && connecting && homeKnown==known && !homeLocked && !lockNotice;
        offline=null;
        connecting=false;
        clearIssue();
        if(surface!=null){root.removeView(surface);surface=null;}
        root.setOnTouchListener(null);
        CaptureSettings.apply(getWindow(),!known || capture.allowed(CaptureSettings.Page.HOME));
        if(reuse) {
            setConnecting(false);
            homeInfo(error);
            return;
        }
        root.removeAllViews();
        root.setBackgroundColor(DARK);
        homeKnown=known;
        homeLocked=lockNotice;
        landing=new ScrollView(this);
        landing.setFillViewport(true);
        landing.setBackgroundColor(DARK);
        root.addView(landing,MATCH,MATCH);
        home=box(true);
        home.setGravity(Gravity.CENTER_HORIZONTAL);
        home.setPadding(dp(26),dp(40),dp(26),dp(28));
        landing.addView(home,MATCH,WRAP);
        LinearLayout brand=box(false);
        ImageView mark=new ImageView(this);
        mark.setImageResource(R.drawable.icon);
        brand.addView(mark,dp(34),dp(34));gap(brand,10);
        brand.addView(text("Skydive Mobile",19,WHITE,true));home.addView(brand,lp(WRAP,WRAP,12));
        home.addView(new Space(this),new LinearLayout.LayoutParams(1,dp(10),1));
        if(lockNotice && known) {
            ImageView lock=new ImageView(this);
            lock.setImageResource(R.drawable.lock);
            home.addView(lock,lp(dp(112),dp(112),0));
        } else home.addView(new DevicesView(this),lp(MATCH,dp(170),0));
        TextView title=text(known?(lockNotice?tr("Mac 已锁定"):tr("你的 Mac")):tr("连接你的 Mac"),30,WHITE,true);
        home.addView(title,lp(WRAP,WRAP,10));
        TextView line=text(known?java.net.URI.create(Pairing.saved(this)).getHost():tr("扫描 Mac 上的二维码，只需配对一次"),15,known?MINT:DIM,false);
        line.setGravity(Gravity.CENTER);
        home.addView(line,lp(MATCH,WRAP,10));
        if(lockNotice && known) {
            String guidance=Boolean.FALSE.equals(screenSharing) ?
                tr("未检测到系统屏幕共享。请先在 Mac 上开启，仅允许自己的账户。") :
                screenSharing==null ? tr("请点「检查并重连」，重新获取 Mac 状态。") :
                !Boolean.TRUE.equals(tailnet) ? tr("内置登录仅适用于 Tailscale 域名模式。使用 IP 直连或同一网络时，请先在 Mac 上解锁。") :
                verifiedOrigin==null ? tr("登录会话已结束。请点「检查并重连」确认 Mac 当前状态。") :
                verifiedPeer==null || verifiedPeer.isEmpty() ? tr("请更新 Mac 主机并确认 Tailscale 已连接，再点「检查并重连」。") :
                tr("画面与语音已暂停。登录正在运行 Skydive 的 Mac 用户后，可切回高清。");
            TextView state=text(guidance,15,WHITE,false);
            state.setGravity(Gravity.CENTER);
            if(!canSignIn())explain(state,guidance,"sharing");
            home.addView(state,lp(MATCH,WRAP,18));
        }
        home.addView(new Space(this),new LinearLayout.LayoutParams(1,dp(22),1.3f));
        actions=box(true);
        int panelWidth=Math.min(dp(390),getResources().getDisplayMetrics().widthPixels-dp(56));
        home.addView(actions,lp(Math.max(dp(200),panelWidth),WRAP,0));
        if(known) {
            boolean canLaunch=canSignIn();
            if(canLaunch)actions.addView(button(tr("在 App 内登录 Mac"),true,v->confirmLogin()),lp(MATCH,dp(56),0));
            connectButton=button(lockNotice?tr("检查并重连"):tr("连接 Mac"),!canLaunch,v->{
                if(connecting){cancelConnect();return;}
                cancelRetry();checkOnce=lockNotice;connect(null);
            });
            actions.addView(connectButton,lp(MATCH,dp(56),canLaunch?12:0));
            LinearLayout row=box(false);
            grow(row,button(canLaunch && hasViewer()?tr("其他查看器"):lockNotice?tr("登录设置"):tr("远程登录"),false,v->{
                if(lockNotice)loginGuide();else requestLogin();
            }));gap(row,10);
            grow(row,button(tr("管理配对"),false,v->manage()));
            actions.addView(row,lp(MATCH,dp(52),12));
        } else {
            connectButton=button(tr("扫描配对码"),true,v->{if(connecting)cancelConnect();else scan();});
            actions.addView(connectButton,lp(MATCH,dp(56),0));
            LinearLayout row=box(false);
            grow(row,button(tr("从相册识别"),false,v->pickImage()));gap(row,10);
            grow(row,button(tr("粘贴链接"),false,v->pasteLink()));
            actions.addView(row,lp(MATCH,dp(52),12));
            TextView manual=button(tr("手动输入配对链接"),false,v->manualLink());
            manual.setTextSize(14);
            manual.setTextColor(MINT);
            manual.setBackgroundColor(Color.TRANSPARENT);
            actions.addView(manual,lp(MATCH,dp(44),6));
        }
        help=text(error.isEmpty()?(lockNotice?tr("解锁后再连接 · 麦克风保持关闭"):tr("麦克风默认关闭，可切换按键语音和实时语音")):error,13,error.isEmpty()?DIM:0xffffad98,false);
        help.setGravity(Gravity.CENTER);
        help.setMinHeight(dp(42));
        home.addView(help,lp(MATCH,WRAP,10));
        if(!error.isEmpty())homeInfo(error);
        retryHint=button(tr("取消自动重连"),false,v->{cancelRetry();showHome(tr("已取消重连"));});
        retryHint.setVisibility(View.GONE);
        home.addView(retryHint,lp(MATCH,WRAP,4));
        TextView language=button(Language.english()?"Language · EN":"语言 · 中文",false,v->chooseLanguage());
        language.setTextSize(13);
        language.setTextColor(MINT);
        language.setBackgroundColor(Color.TRANSPARENT);
        TextView screenshots=button(tr("截屏与录屏"),false,v->{
            if(live || connecting || desktop!=null)return;
            cancelRetry();
            capture.open(this);
        });
        screenshots.setTextSize(13);
        screenshots.setTextColor(MINT);
        screenshots.setBackgroundColor(Color.TRANSPARENT);
        LinearLayout settings=box(false);
        settings.addView(language,lp(WRAP,dp(46),0));
        gap(settings,12);
        settings.addView(screenshots,lp(WRAP,dp(46),0));
        home.addView(settings,lp(WRAP,WRAP,0));
        actions.addView(button(tr("图文教程"),false,v->{
            openGuide(null);
        }),lp(MATCH,dp(46),12));
    }

    void chooseLanguage(){
        if(live || connecting || desktop!=null)return;
        cancelRetry();
        String[] values={"system","zh","en"};
        int current=java.util.Arrays.asList(values).indexOf(Language.selection(this));
        new android.app.AlertDialog.Builder(this).setTitle(tr("选择语言"))
            .setSingleChoiceItems(new String[]{tr("跟随系统"),"简体中文","English"},current,(dialog,index)->{
                dialog.dismiss();
                if(live || connecting || desktop!=null)return;
                Language.select(this,values[index]);
                showHome("");
            }).setNegativeButton(tr("取消"),null).show();
    }

    void setConnecting(boolean pending){
        connectButton.setText(pending?tr("取消连接"):homeKnown?(homeLocked?tr("检查并重连"):tr("连接 Mac")):tr("扫描配对码"));
        for(int i=0;i<actions.getChildCount();i++){
            View child=actions.getChildAt(i);
            if(child==connectButton)continue;
            child.setEnabled(!pending);
            child.setAlpha(pending ? .5f : 1f);
            if(child instanceof LinearLayout row) {
                for(int j=0;j<row.getChildCount();j++)row.getChildAt(j).setEnabled(!pending);
            }
        }
        if(retryHint!=null)retryHint.setVisibility(View.GONE);
        help.setOnClickListener(null);
        help.setClickable(false);
        if(pending){help.setText(tr("正在连接 Mac 并载入桌面…"));help.setTextColor(MINT);}
    }

    void cancelConnect(){
        cancelRetry();
        if(link!=null){link.fail(tr("已取消连接"));link=null;}
        showHome(tr("已取消连接"));
    }

    void requestLogin(){
        if(!foreground || live || link!=null || connecting || desktop!=null)return;
        cancelRetry();
        if(RemoteLogin.host(Pairing.saved(this),null)==null){loginGuide();return;}
        checkOnce=true;loginRequested=true;connect(null);
        if(connecting)help.setText(tr("正在检查 Mac，已解锁时直接进入桌面…"));
        else loginRequested=false;
    }

    boolean canSignIn(){
        return foreground && lockNotice && Boolean.TRUE.equals(screenSharing)
            && Boolean.TRUE.equals(tailnet) && verifiedOrigin!=null && verifiedPeer!=null && !verifiedPeer.isEmpty()
            && verifiedOrigin.equals(Pairing.saved(this)) && Link.now()-lockedAt<120000
            && RemoteLogin.host(verifiedOrigin,true)!=null;
    }
    void confirmLogin(){
        cancelRetry();
        if(!canSignIn()){requestLogin();return;}
        String origin=verifiedOrigin;
        new android.app.AlertDialog.Builder(this)
            .setTitle(tr("连接 Mac 屏幕共享"))
            .setMessage(RemoteLogin.host(origin,true)+tr("\n\n请确认这是你自己的 Mac。登录组件通过 Tailscale 直连此主机，仅本次使用密码。解锁后自动切回高清。断开或切到后台可能使 Mac 重新锁屏。"))
            .setPositiveButton(tr("继续"),(d,i)->{
                if(!canSignIn() || !origin.equals(verifiedOrigin) || desktop!=null){
                    problem(tr("状态已变化，请重新检查 Mac"),"login");return;
                }
                try{
                    desktop=new MacLoginDialog(this,origin,verifiedPeer,new MacLoginDialog.Events(){
                        public void checkDesktop(){
                            if(!foreground || !origin.equals(Pairing.saved(MainActivity.this))) {
                                endLogin();return;
                            }
                            cancelRetry();checkOnce=true;
                            connect(null);
                        }
                        public void ended(String reason){
                            desktop=null;verifiedOrigin=verifiedPeer=null;cancelRetry();
                            if(link!=null)link.fail(reason);
                            else showHome(reason);
                        }
                    });
                    desktop.open();
                }catch(RuntimeException e){endLogin();problem(tr("登录组件不可用，请更新 Android System WebView 或使用其他查看器。"),"login");}
            })
            .setNegativeButton(tr("取消"),null).show();
    }
    void endLogin(){
        if(desktop!=null){desktop.close();desktop=null;verifiedOrigin=verifiedPeer=null;}
    }

    void loginGuide() {
        cancelRetry();
        String saved=Pairing.saved(this);
        String host=RemoteLogin.host(saved,tailnet);
        boolean available=host!=null && Boolean.TRUE.equals(screenSharing) && hasViewer();
        String info=tr("在 Mac 打开「系统设置 → 通用 → 共享 → 屏幕共享」，仅允许自己的账号。")
            +tr("\n\n请先检查 Mac 状态。锁屏时使用内置登录，已解锁时直接进入桌面。");
        if(host==null)info+=tr("\n\n外出连接需要先在 Mac 旁通过 Tailscale 配对。");
        else info+="\n\n"+host+"  ·  5900";
        android.app.AlertDialog.Builder guide=new android.app.AlertDialog.Builder(this)
            .setTitle(available?tr("使用远程桌面登录"):tr("远程登录准备")).setMessage(info)
            .setNegativeButton(tr("关闭"),null);
        if(host!=null)guide.setNeutralButton(tr("复制地址"),(d,i)->{
            getSystemService(android.content.ClipboardManager.class)
                .setPrimaryClip(android.content.ClipData.newPlainText("Mac",host));
        });
        if(available)guide.setPositiveButton(tr("选择应用"),(d,i)->openViewer(saved));
        else if(host!=null)guide.setPositiveButton(canSignIn()?tr("在 App 内登录"):tr("检查并重连"),(d,i)->{
            if(canSignIn())confirmLogin();else requestLogin();
        });
        guide.show();
    }
    private static final String[] VIEWERS={"com.gaurav.avnc","com.iiordanov.freebVNC","com.iiordanov.bVNC"};
    boolean hasViewer(){
        for(String name:VIEWERS)if(getPackageManager().getLaunchIntentForPackage(name)!=null)return true;
        return false;
    }
    void openViewer(String origin){
        String destination=RemoteLogin.viewerAddress(origin,tailnet);
        if(destination==null || !origin.equals(Pairing.saved(this)))return;
        String[] packages=VIEWERS;
        var names=new java.util.ArrayList<String>();
        var targets=new java.util.ArrayList<Intent>();
        for(String name:packages){
            Intent view=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(destination)).setPackage(name);
            if(view.resolveActivity(getPackageManager())==null)
                view=getPackageManager().getLaunchIntentForPackage(name);
            if(view==null)continue;
            targets.add(view);
            names.add((name.equals(packages[0])?"AVNC":name.equals(packages[1])?"bVNC":"bVNC Pro")+
                      (view.getData()==null?tr(" · 手动选择 Mac"):""));
        }
        if(targets.isEmpty()){
            new android.app.AlertDialog.Builder(this).setTitle(tr("未找到兼容的查看器"))
                .setMessage(tr("可自行安装支持 Mac 用户认证的可信远程桌面应用。已有其他应用时，复制地址后手动连接。"))
                .setPositiveButton(tr("复制 Mac 地址"),(d,i)->getSystemService(android.content.ClipboardManager.class)
                    .setPrimaryClip(android.content.ClipData.newPlainText("Mac",RemoteLogin.host(origin,tailnet))))
                .setNeutralButton(tr("查看图文教程"),(d,i)->openGuide("login"))
                .setNegativeButton(tr("关闭"),null).show();
            return;
        }
        new android.app.AlertDialog.Builder(this).setTitle(tr("选择受信任的查看器"))
            .setItems(names.toArray(new String[0]),(d,i)->{
                if(!origin.equals(Pairing.saved(this)))return;
                loginReturn.opening(origin);
                try {startActivity(targets.get(i));}
                catch(android.content.ActivityNotFoundException|SecurityException ex){
                    loginReturn.cancel();problem(tr("无法打开查看器，请复制地址手动连接"),"login");
                }
            }).setNegativeButton(tr("取消"),null).show();
    }

    void manage(){
        cancelRetry();
        endLogin();
        new android.app.AlertDialog.Builder(this).setTitle(tr("管理配对"))
            .setItems(new String[]{tr("扫描新配对码"),tr("从相册识别"),tr("粘贴新配对链接"),tr("忘记此 Mac"),tr("手动输入配对链接")},(d,i)->{
                if(i==0)scan();
                if(i==1)pickImage();
                if(i==2)pasteLink();
                if(i==4)manualLink();
                if(i==3)new android.app.AlertDialog.Builder(this)
                    .setMessage(tr("忘记后，需要在电脑旁重新扫码。"))
                    .setPositiveButton(tr("忘记"),(dialog,k)->{Pairing.forget(this);loginReturn.cancel();lockNotice=false;screenSharing=null;tailnet=null;showHome(tr("已忘记 Mac"));})
                    .setNegativeButton(tr("取消"),null).show();
            }).show();
    }
    void manualLink(){
        if(connecting || live)return;
        EditText link=new EditText(this);
        link.setHint("https://…/#…");
        link.setSingleLine();
        link.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        link.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        link.setSaveEnabled(false);
        link.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(2048)});
        new android.app.AlertDialog.Builder(this)
            .setTitle(tr("手动输入配对链接"))
            .setMessage(tr("在 Mac 上选择「添加手机 → 复制配对链接」。请输入包含地址与一次性配对码的完整链接。"))
            .setView(link)
            .setPositiveButton(tr("确认 Mac 地址"),(dialog,i)->confirmHost(link.getText().toString()))
            .setNegativeButton(tr("取消"),null).show();
    }
    void pasteLink(){
        var clip=getSystemService(android.content.ClipboardManager.class).getPrimaryClip();
        CharSequence value=clip!=null && clip.getItemCount()>0 ? clip.getItemAt(0).getText():null;
        if(value==null || value.length()>2048){explain(help,tr("请先复制 Mac 上的配对链接"),"pair");return;}
        confirmHost(value.toString());
    }
    void confirmHost(String raw){
        if(isFinishing() || isDestroyed() || connecting || live)return;
        try{
            String address=new Pairing(this,raw).origin;
            new android.app.AlertDialog.Builder(this).setTitle(tr("确认 Mac 地址"))
                .setMessage(address+"\n"+(homeKnown?tr("连接成功后将替换已配对的 Mac。"):tr("请核对地址与本机生成的配对信息。")))
                .setPositiveButton(tr("连接"),(d,i)->connect(raw))
                .setNegativeButton(tr("取消"),null).show();
        }catch(RuntimeException e){explain(help,tr("请使用 Mac 主机生成的完整配对链接"),"pair");}
    }

    private static final int PICK_IMAGE=128;
    void pickImage() {
        Intent choose=new Intent(Build.VERSION.SDK_INT>=33 ? MediaStore.ACTION_PICK_IMAGES : Intent.ACTION_OPEN_DOCUMENT);
        choose.setType("image/*");
        if(choose.resolveActivity(getPackageManager())==null) {
            choose=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*");
        }
        try {startActivityForResult(choose,PICK_IMAGE);}
        catch(android.content.ActivityNotFoundException ex){explain(help,tr("未找到照片选择器，请粘贴链接。"),"pair");}
    }
    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        if(code!=PICK_IMAGE || result!=RESULT_OK || data==null || live)return;
        int generation=screenId;
        homeInfo(tr("正在本机识别…"));
        new Thread(()->{
            try {
                String text=Gallery.read(getContentResolver(),data.getData());
                var uri=java.net.URI.create(text);
                if(uri.getHost()==null || uri.getRawUserInfo()!=null ||
                   !("https".equals(uri.getScheme()) ||
                    ("http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost()))))
                    throw new IllegalArgumentException();
                ui.post(()->{
                    if(isFinishing() || isDestroyed() || generation!=screenId)return;
                    homeInfo("");
                    confirmHost(text);
                });
            } catch (Exception ex) {
                ui.post(()->{if(generation==screenId)explain(help,tr("请选一张只含一个清晰配对码的图片"),"pair");});
            }
        },"Local QR").start();
    }

    void scan() {
        GmsBarcodeScanning.getClient(this).startScan()
            .addOnSuccessListener(code->{if(code.getRawValue()!=null)confirmHost(code.getRawValue());})
            .addOnFailureListener(e->{
                if(isFinishing() || isDestroyed() || connecting || live)return;
                new android.app.AlertDialog.Builder(this).setTitle(tr("扫码服务不可用"))
                    .setItems(new String[]{tr("从相册识别"),tr("粘贴链接"),tr("查看图文教程")},(dialog,index)->{
                        if(index==0)pickImage();
                        else if(index==1)pasteLink();
                        else openGuide("pair");
                    }).setNegativeButton(tr("取消"),null).show();
            });
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=60 || !live || isFinishing() || isDestroyed())return;
        if(results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED){
            toast(tr("麦克风已就绪，请再次操作语音按钮"));return;
        }
        new android.app.AlertDialog.Builder(this).setTitle(tr("开启手机麦克风"))
            .setMessage(tr("在「权限 → 麦克风」中选择「仅在使用中允许」。返回播放器后，使用语音按钮开启麦克风。"))
            .setPositiveButton(tr("打开本机设置"),(d,i)->SetupGuide.openSettings(this))
            .setNeutralButton(tr("查看图文教程"),(d,i)->openGuide("sound"))
            .setNegativeButton(tr("继续观看"),null).show();
    }
    void connect(String raw) {
        if(link!=null || live || connecting || isFinishing() || isDestroyed())return;
        if(raw!=null && raw.isBlank()){explain(help,tr("请先粘贴 Mac 生成的配对链接"),"pair");return;}
        final Pairing pair;
        try{pair=new Pairing(this,raw);}catch(RuntimeException e){
            if(offline!=null)leavePlayer(tr("请重新配对这台 Mac"));else explain(help,tr("无效的配对链接"),"pair");
            return;
        }
        ui.removeCallbacks(retry);
        if(raw!=null)checkOnce=false;
        wantsConnection=raw==null && !checkOnce;
        connecting=true;
        int generation=++screenId;
        if(offline!=null){
            reconnectButton.setEnabled(false);
            reconnectButton.setText(tr("正在重连…"));
            connectionIssue.setOnClickListener(null);
            connectionIssue.setClickable(false);
            connectionIssue.setText(tr("正在等待 Mac 画面"));
            try {link=new Link(pair,surface.getHolder().getSurface(),new Listener(generation));}
            catch(RuntimeException e){showOffline(tr("请确认主机在线后重试"));}
            return;
        }
        CaptureSettings.apply(getWindow(),capture.allowed(CaptureSettings.Page.DESKTOP)
            && (!homeKnown || capture.allowed(CaptureSettings.Page.HOME)));
        setConnecting(true);
        // Decode behind the opaque home screen. Keep it mounted across retries.
        surface=new SurfaceView(this);
        SurfaceView target=surface;
        root.addView(surface,0,new FrameLayout.LayoutParams(MATCH,MATCH,Gravity.CENTER));
        surface.getHolder().addCallback(new SurfaceHolder.Callback(){
            public void surfaceCreated(SurfaceHolder holder){
                if(screenId!=generation || link!=null) return;
                try {link=new Link(pair,holder.getSurface(),new Listener(generation));}
                catch(RuntimeException e){ui.post(()->{if(screenId==generation){endLogin();showHome(tr("无法连接，请检查配对信息。"));}});}
            }
            public void surfaceChanged(SurfaceHolder h,int fmt,int w,int hgt){}
            public void surfaceDestroyed(SurfaceHolder h){
                if(surface==target && link!=null)link.fail(tr("已暂停，返回后会自动重连。"));
            }
        });
    }

    void showPlayer(){
        removePointer();
        pointer=new PointerOverlay(this);
        root.addView(pointer,MATCH,MATCH);
        connecting=false;
        live=true;
        CaptureSettings.apply(getWindow(),capture.allowed(CaptureSettings.Page.DESKTOP));
        if(offline!=null){
            root.removeView(offline);
            offline=null;
        }else{
            root.removeView(landing);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        root.setBackgroundColor(Color.BLACK);
        immersive(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        liveMic=false;
        showMenu=false;
        topShade=new View(this);
        bottomShade=new View(this);
        topShade.setBackground(PlayerChrome.scrim(true));
        bottomShade.setBackground(PlayerChrome.scrim(false));
        root.addView(topShade,new FrameLayout.LayoutParams(MATCH,dp(118),Gravity.TOP));
        root.addView(bottomShade,new FrameLayout.LayoutParams(MATCH,dp(146),Gravity.BOTTOM));
        top=box(false);
        status=text(tr("连接中…"),14,MINT,true);
        status.setOnClickListener(v->{
            Link current=link;
            if(current==null || !current.canControl())return;
            release();
            ui.removeCallbacks(hide);
            new android.app.AlertDialog.Builder(this).setTitle("Skydive")
                .setItems(new String[]{tr("打开 Skydive"),tr("开始监听"),tr("结束监听")},(dialog,index)->{
                    if(current==link)current.skydive(new String[]{"open","listen","end"}[index]);
                }).setOnDismissListener(d->{if(live)bars(true);}).show();
        });
        top.addView(status,WRAP,dp(44));
        grow(top,new Space(this));
        rotate=button(tr("横屏"),false,v->{
            setRequestedOrientation(wide()?ActivityInfo.SCREEN_ORIENTATION_PORTRAIT:ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            bars(true);
        });
        rotate.setOnLongClickListener(v->{setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);toast(tr("已跟随系统旋转"));return true;});
        autoRotate=button(tr("自动"),false,v->{
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            bars(true);
        });
        top.addView(autoRotate);gap(top,8);
        top.addView(rotate);gap(top,8);
        leave=button(tr("断开"),false,v->requestDisconnect());
        top.addView(leave);
        root.addView(top,new FrameLayout.LayoutParams(MATCH,WRAP,Gravity.TOP));
        bottom=box(false);
        LinearLayout meta=box(true);
        modeText=text(tr("等待画面"),13,WHITE,true);details=text("H.264",11,DIM,false);
        modeText.setSingleLine(true);details.setSingleLine(true);
        meta.addView(modeText);meta.addView(details,lp(MATCH,WRAP,3));
        PlayerChrome.panel(meta);
        grow(bottom,meta);
        gap(bottom,8);
        fit=button(tr("全景"),false,v->{setView(.5,.5,1);bars(true);});
        bottom.addView(fit);
        root.addView(bottom,new FrameLayout.LayoutParams(WRAP,WRAP,Gravity.BOTTOM|Gravity.START));
        voiceMode=button(tr("按键"),false,v->switchVoiceMode());
        root.addView(voiceMode,new FrameLayout.LayoutParams(WRAP,dp(46),Gravity.BOTTOM|Gravity.END));
        talk=button(tr("按住说话"),true,v->{
            if(!liveMic)return;
            if(heldPress==0)startVoice();else release();
        });
        talk.setEnabled(false);
        talk.setOnTouchListener((v,e)->{
            if(liveMic)return false; // require a complete tap to open the live mic
            switch(e.getActionMasked()){
                case MotionEvent.ACTION_DOWN: startVoice(); break;
                case MotionEvent.ACTION_UP: case MotionEvent.ACTION_CANCEL: case MotionEvent.ACTION_POINTER_DOWN:
                    release();break;
            }
            return true;
        });
        floating=wide();
        root.addView(talk,new FrameLayout.LayoutParams(dp(184),dp(56),Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL));
        x=y=.5;z=1;chrome=true;
        operate=button(tr("操控"),false,v->{
            if(!controlling && (link==null || !link.canClick())){
                problem(tr("鼠标控制未启用。请在 Mac 主机设置中允许已配对手机操控鼠标。"),"mouse");
                return;
            }
            if(!controlling && !link.canPoint()){
                problem(tr("虚拟鼠标需要更新 Mac 主机"),"mouse");
                return;
            }
            release();
            setControl(!controlling);
            bars(!controlling);
        });
        var o=new FrameLayout.LayoutParams(WRAP,dp(46),Gravity.BOTTOM|Gravity.END);
        root.addView(operate,o);
        gestures();
        layoutVideo();
        bars(!floating,false);
    }

    final class Listener implements Link.UI {
        final int generation;
        Listener(int id){generation=id;}
        void post(Runnable action){ui.post(()->{if(generation==screenId)action.run();});}
        public void locked(Boolean sharing,Boolean privateNetwork,String verified,String peer){post(()->{
            boolean requested=loginRequested;
            loginRequested=false;
            verifiedPeer=peer;
            cancelRetry();link=null;
            lockNotice=true;screenSharing=sharing;tailnet=privateNetwork;
            lockedAt=Link.now();verifiedOrigin=verified;
            checkOnce=false;
            if (desktop!=null && (!desktop.checking() || !canSignIn() || !desktop.matches(verified,peer)))endLogin();
            showHome("");
            if(desktop!=null)desktop.showAgain(tr("Mac 仍处于锁屏状态，请在当前桌面完成登录。"));
            else if(requested && canSignIn())confirmLogin();
        });}
        public void firstFrame(){post(()->{
            if(!connecting || link==null || !link.hasFrame() || !foreground)return;
            loginRequested=false;lockNotice=false;checkOnce=false;screenSharing=null;tailnet=null;
            wantsConnection=true;retries=0;
            showPlayer();
            if(desktop!=null) desktop.firstFrame();
        });}
        public void size(int w,int h){
            post(()->{width=w;height=h;layoutVideo();});
        }
        public void finish(String reason,boolean rejected){post(()->{
            link=null;
            if(rejected) {
                cancelRetry();verifiedOrigin=null;lockNotice=false;
            }
            if(desktop!=null && desktop.checking()){
                cancelRetry();endLogin();
                verifiedOrigin=verifiedPeer=null;
                showHome(tr("已关闭登录会话。")+reason);
                return;
            }
            boolean interrupted=(live || offline!=null) && wantsConnection && foreground && !lockNotice && !rejected
                && !Pairing.saved(MainActivity.this).isEmpty();
            if(desktop!=null){cancelRetry();endLogin();}
            if(interrupted){showOffline(reason);return;}
            showHome(reason);
            scheduleRetry();
        });}
        public void rect(double cx,double cy,double zoom){post(()->{
            if(Link.now()-lastView>60){x=cx;y=cy;z=zoom;}
        });}
        public void skyMessage(String message,boolean ok){
            post(()->{if(ok)toast(message);else problem(message,"chatgpt");});
        }
        public void audioError(int id){post(()->{
            if(heldPress!=id)return;
            release();
            problem(tr("语音已暂停，请检查连接和麦克风权限。"),"sound");
        });}
        public void status(String mode,int fps,int level,boolean active) {
            post(()->{
                boolean changed=!mode.equals(audio);
                audio=mode;
                if(!live)return;
                boolean enabled=!mode.equals("off");
                if(controlling && (link==null || !link.canPoint()))setControl(false);
                boolean hasMenu=link!=null && link.canControl();
                status.setText(hasMenu ? "Skydive" : mode.equals("meter")?tr("仅测音"):enabled?tr("已连接"):tr("仅观看"));
                status.setEnabled(hasMenu);
                if(hasMenu!=showMenu){showMenu=hasMenu;PlayerChrome.button(status,"menu",hasMenu);}
                String input=tr("电平  ")+Math.max(0,Math.min(100,(int)(level*100L/32768)))+"%";
                modeText.setText(active?input:width+" × "+height);
                details.setText(String.format(Locale.ROOT,"%d fps  ·  %.1f×",fps,z));
                if(changed || enabled!=talk.isEnabled()){
                    if(!enabled || mode.equals("meter")){release();liveMic=false;}
                    layoutVideo();
                }
                if(heldPress!=0 && mode.equals("meter"))talk.setText(input);
            });
        }
    }
    // Keep the video surface mounted, with no gestures, mic or controls
    // until an explicit reconnect has decoded its own first frame.
    void showOffline(String reason){
        removePointer();
        ++screenId;
        cancelRetry();
        live=connecting=controlling=false;
        heldPress=0;
        audio="off";
        ui.removeCallbacks(hide);ui.removeCallbacks(finalView);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        clearIssue();
        if(offline==null){
            root.setOnTouchListener(null);
            for(View v:new View[]{top,bottom,operate,talk,voiceMode,topShade,bottomShade})root.removeView(v);
            offline=new FrameLayout(this);
            offline.setBackgroundColor(0x85000000);
            offline.setClickable(true);
            var card=box(true);
            card.setGravity(Gravity.CENTER_HORIZONTAL);
            card.setBackground(bg(0xf5131b1e,20));
            card.setPadding(dp(18),dp(20),dp(18),dp(12));
            card.addView(text(tr("连接已断开"),20,WHITE,true));
            connectionIssue=text("",13,DIM,false);
            connectionIssue.setGravity(Gravity.CENTER);
            card.addView(connectionIssue,lp(MATCH,WRAP,10));
            reconnectButton=button(tr("重新连接"),true,v->{if(!connecting && offline!=null)connect(null);});
            returnHome=button(tr("返回首页"),false,v->leavePlayer(tr("已返回首页")));
            card.addView(reconnectButton,lp(MATCH,WRAP,18));
            card.addView(returnHome,lp(MATCH,WRAP,8));
            offline.addView(card,new FrameLayout.LayoutParams(Math.min(dp(320),
                Math.min(root.getWidth(),root.getHeight())-dp(24)),WRAP,Gravity.CENTER));
            root.addView(offline,MATCH,MATCH);
        }
        explain(connectionIssue,reason,"offline");
        reconnectButton.setEnabled(true);
        reconnectButton.setText(tr("重新连接"));
    }
    void leavePlayer(String reason){
        cancelRetry();endLogin();
        if(link!=null){link.fail(reason);link=null;}
        showHome(reason);
    }
    void startVoice(){
        cancelPointer();
        clearIssue();
        if(heldPress!=0 || !live || !foreground || !hasWindowFocus() || link==null || !link.hasFrame()
                || audio.equals("off") || (liveMic && audio.equals("meter")))return;
        if(liveMic && controlling)setControl(false);
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},60);
            return; // A permission grant never starts the microphone.
        }
        heldPress=link.down();
        if(heldPress==0){problem(tr("连接尚未就绪。请等待桌面画面载入后启动语音。"),"sound");return;}
        ui.removeCallbacks(hide);
        styleTalk();
        bars(false,false);
    }
    void release() {
        if(link!=null)link.release();
        if(heldPress!=0){heldPress=0;styleTalk();if(!floating && live)bars(true);}
    }
    void switchVoiceMode(){
        if(!live || link==null)return;
        release();
        if(controlling)setControl(false);
        if(audio.equals("meter") || audio.equals("off")){
            problem(tr("实时语音需要在 Mac 启用「手机麦克风」模式。"),"sound");
            return;
        }
        liveMic=!liveMic;
        updateVoiceMode();styleTalk();bars(true);
        talk.announceForAccessibility(liveMic?tr("实时语音"):tr("按键语音"));
    }
    void tool(TextView view,String label,String kind,boolean selected,boolean iconOnly){
        view.setText(iconOnly?"":label);
        view.setContentDescription(label);
        view.setTooltipText(label);
        PlayerChrome.button(view,kind,selected);
    }
    void updateVoiceMode(){
        String label=liveMic?tr("实时语音"):tr("按键语音");
        tool(voiceMode,label,"mode",liveMic,compactControls);
        voiceMode.setContentDescription(tr("切换按键语音和实时语音")+" · "+label);
    }
    void styleTalk(){
        boolean sending=heldPress!=0,enabled=!audio.equals("off");
        talk.setEnabled(enabled);
        talk.setVisibility(enabled ? View.VISIBLE:View.GONE);
        talk.setText(liveMic ? (sending?tr("语音传输中 · 静音"):tr("开启麦克风")) :
            sending?tr("松开停止"):audio.equals("meter")?tr("按住测音"):tr("按住说话"));
        PlayerChrome.voice(talk,liveMic,sending,floating);
    }
    void styleControl(){
        tool(operate,controlling?tr("退出操控"):tr("操控"),"pointer",controlling,compactControls);
    }
    void setControl(boolean enabled){
        cancelPointer();
        controlling=enabled;
        if(pointer!=null)pointer.setVisibility(enabled?View.VISIBLE:View.GONE);
        if(enabled)toast(tr("单指移动指针，轻触单击，长按拖拽。双指缩放或平移。"));
        styleControl();
        operate.setVisibility(chrome || controlling ? View.VISIBLE:View.GONE);
    }
    void bars(boolean visible){bars(visible,true);}
    void bars(boolean visible,boolean animate){
        chrome=visible;
        operate.setVisibility(visible || controlling ? View.VISIBLE:View.GONE);
        ui.removeCallbacks(hide);
        for(View bar:new View[]{top,bottom,voiceMode,topShade,bottomShade}){
            bar.animate().cancel();
            if(!animate){
                bar.setAlpha(visible?1:0);
                bar.setVisibility(visible?View.VISIBLE:View.GONE);
                continue;
            }
            if(visible)bar.setVisibility(View.VISIBLE);
            bar.animate().alpha(visible?1:0).setDuration(145)
                .withEndAction(()->{if(!visible)bar.setVisibility(View.GONE);}).start();
        }
        if(visible && (heldPress==0 || liveMic) && (wide() || heldPress!=0))ui.postDelayed(hide,2700);
    }
    void requestDisconnect(){
        if(desktop!=null)desktop.requestDisconnect();
        else disconnect(tr("已结束串流。请在 Mac 确认 Skydive 已停止。"));
    }
    void disconnect(String reason){cancelRetry();endLogin();if(link!=null)link.fail(reason);}
    void layoutVideo(){
        if(!live || root.getWidth()==0 || root.getHeight()==0 || surface==null || width<1 || height<1)return;
        boolean rotated=floating!=wide();
        floating=wide();
        if(rotated)release();
        WindowInsets insets=root.getRootWindowInsets();
        int safeBottom=0,safeTop=0,side=dp(floating?24:14);
        if(insets!=null && Build.VERSION.SDK_INT>=30){
            Insets safe=insets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            safeBottom=safe.bottom; safeTop=safe.top; side=Math.max(side,Math.max(safe.left,safe.right)+dp(8));
        }else if(insets!=null){
            safeBottom=insets.getStableInsetBottom();
            safeTop=insets.getStableInsetTop();
        }
        int edge=Math.max(dp(16),safeBottom+dp(8));
        int room=root.getWidth()-2*side;
        int pillWidth=Math.min(room,dp(floating?164:184));
        int pillHeight=dp(floating?48:56);
        int reserve=audio.equals("off")?0:edge+pillHeight+dp(5);
        VideoLayout image=VideoLayout.fit(root.getWidth(),root.getHeight(),width,height,reserve);
        var video=new FrameLayout.LayoutParams(image.width,image.height,Gravity.TOP|Gravity.CENTER_HORIZONTAL);
        video.topMargin=image.top;
        surface.setLayoutParams(video);
        if(pointer!=null)pointer.invalidate();
        int wing=(room-pillWidth)/2-dp(10);
        boolean sameRow=floating && wing>=dp(174);
        int toolsY=sameRow?edge:edge+pillHeight+dp(12);
        compactControls=(sameRow?wing:room/2)<dp(256);
        var t=(FrameLayout.LayoutParams)top.getLayoutParams();
        t.setMargins(side,Math.max(dp(12),safeTop+dp(6)),side,0);
        top.setLayoutParams(t);
        topShade.getLayoutParams().height=t.topMargin+dp(92);
        bottomShade.getLayoutParams().height=toolsY+dp(104);
        PlayerChrome.button(status,"menu",showMenu);
        boolean shortTop=room<dp(500);
        tool(autoRotate,tr("自动"),"auto",false,shortTop);
        tool(rotate,floating?tr("竖屏"):tr("横屏"),"rotate",false,shortTop);
        tool(leave,tr("断开"),"disconnect",false,shortTop);
        tool(fit,tr("全景"),"fit",false,compactControls);
        styleControl();updateVoiceMode();styleTalk();
        var pill=(FrameLayout.LayoutParams)talk.getLayoutParams();
        pill.width=pillWidth; pill.height=pillHeight; pill.bottomMargin=edge;
        talk.setLayoutParams(pill);
        var mode=(FrameLayout.LayoutParams)voiceMode.getLayoutParams();
        mode.width=compactControls?dp(46):dp(126);
        mode.setMarginEnd(side);mode.bottomMargin=toolsY;
        voiceMode.setLayoutParams(mode);
        var control=(FrameLayout.LayoutParams)operate.getLayoutParams();
        control.width=compactControls?dp(46):dp(120);
        control.setMarginEnd(side+mode.width+dp(8));control.bottomMargin=toolsY;
        operate.setLayoutParams(control);
        var panel=(FrameLayout.LayoutParams)bottom.getLayoutParams();
        panel.width=Math.min(dp(compactControls?176:216),sameRow?wing:room-mode.width-control.width-dp(20));
        panel.setMarginStart(side);
        panel.bottomMargin=toolsY;
        bottom.setLayoutParams(panel);
        if(rotated)bars(!floating,false);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration c){
        super.onConfigurationChanged(c);
        if(live) {cancelPointer();release();root.post(()->{if(live)layoutVideo();});}
    }
    void setView(double cx,double cy,double scale) {
        if(link==null)return;
        z=Math.max(1,Math.min(scale,4));
        double edge=.5/z;
        x=Math.max(edge,Math.min(1-edge,cx));y=Math.max(edge,Math.min(1-edge,cy));
        long now=Link.now();ui.removeCallbacks(finalView);
        if (now-lastView>=105) {lastView=now;link.view(x,y,z);}
        else ui.postDelayed(finalView,115);
    }
    void gestures(){
        int generation=screenId;
        var zoom=new ScaleGestureDetector(this,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
            @Override public boolean onScale(ScaleGestureDetector d) {
                double dz=Math.max(1,Math.min(4,z*d.getScaleFactor()));
                double dx=(d.getFocusX()-surface.getLeft()-surface.getWidth()/2.)/surface.getWidth();
                double dy=(d.getFocusY()-surface.getTop()-surface.getHeight()/2.)/surface.getHeight();
                setView(x+dx*(1/z-1/dz),y+dy*(1/z-1/dz),dz);
                return true;
            }
        });
        zoom.setQuickScaleEnabled(false);
        var g=new GestureDetector(this,new GestureDetector.SimpleOnGestureListener(){
            public boolean onDown(MotionEvent e){return true;}
            public boolean onSingleTapConfirmed(MotionEvent e){
                if(!live || generation!=screenId || (heldPress!=0 && !liveMic))return true;
                if(!controlling)bars(!chrome);
                return true;
            }
            public boolean onDoubleTap(MotionEvent e) {
                if(controlling || !live || generation!=screenId || surface==null ||
                        e.getX()<surface.getLeft() || e.getX()>=surface.getRight() ||
                        e.getY()<surface.getTop() || e.getY()>=surface.getBottom())return true;
                if(z>1.05)setView(.5,.5,1);
                else setView(.5+(e.getX()-surface.getLeft()-surface.getWidth()/2.)/surface.getWidth(),
                     .5+(e.getY()-surface.getTop()-surface.getHeight()/2.)/surface.getHeight(),2);
                return true;
            }
            public boolean onScroll(MotionEvent a,MotionEvent b,float dx,float dy){
                if(!zoom.isInProgress() && z>1) setView(x+dx/(surface.getWidth()*z),y+dy/(surface.getHeight()*z),z);
                return true;
            }
        });
        root.setOnTouchListener((v,e)->{
            if(!live)return false;
            if(controlling && pointer!=null)pointer.touch(e);
            else {zoom.onTouchEvent(e);g.onTouchEvent(e);}
            return true;
        });
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(!focus){cancelPointer();release();}else if(live)immersive(true);
    }
    @Override protected void onPause(){
        foreground=false;release();
        if(live && controlling)setControl(false);
        super.onPause();
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;
        if(connecting && link!=null && link.hasFrame())new Listener(screenId).firstFrame();
        if(loginReturn.consume(Pairing.saved(this)) && !live && !connecting) {
            cancelRetry();checkOnce=true;connect(null);
        } else if(wantsConnection && !live && !connecting) scheduleRetry();
    }
    @Override protected void onStop(){
        foreground=false;loginReturn.background();verifiedOrigin=verifiedPeer=null;ui.removeCallbacks(retry);
        if(desktop!=null){cancelRetry();endLogin();}
        if(offline!=null)leavePlayer(tr("已暂停连接"));
        else if (link!=null)link.fail(tr("已暂停，返回后会自动重连。"));
        else if(connecting)showHome(tr("已暂停连接"));
        super.onStop();
    }
    @Override protected void onDestroy(){removePointer();endLogin();screenId++;disconnect(tr("已断开"));super.onDestroy();}
    @Override public void onBackPressed(){if(offline!=null)leavePlayer(tr("已返回首页"));else if(live)requestDisconnect();else if(connecting)cancelConnect();else super.onBackPressed();}
}
