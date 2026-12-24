package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;

import android.app.Dialog;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.io.IOException;

import static io.github.kisara115522.diverelay.MainActivity.*;

/** Offline instructions shared with iPhone. Actions are fixed native controls. */
final class SetupGuide {
    private final MainActivity app;
    private final Dialog dialog;
    private final JSONArray pages;
    private final ScrollView scroll;
    private final LinearLayout content;
    private final TextView position, previous, next;
    private int index;

    SetupGuide(MainActivity app) throws IOException, JSONException {
        this.app=app;
        try(var file=app.getAssets().open(Language.english()?"guide/steps.en.json":"guide/steps.json");
            var scanner=new java.util.Scanner(file,"UTF-8")){
            pages=new JSONArray(scanner.useDelimiter("\\A").next());
        }
        dialog=new Dialog(app,android.R.style.Theme_Material_NoActionBar);
        var root=app.box(true);
        root.setBackgroundColor(DARK);
        root.setOnApplyWindowInsetsListener((v,i)->{
            var safe=i.getSystemWindowInsets();
            v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return i;
        });
        var header=app.box(false);
        int edge=app.dp(20);
        header.setPadding(edge,app.dp(14),edge,app.dp(10));
        position=app.text("",16,MINT,true);
        position.setMinHeight(app.dp(44));
        position.setGravity(Gravity.CENTER_VERTICAL);
        position.setOnClickListener(v->{
            String[] labels=new String[pages.length()];
            for(int n=0;n<labels.length;n++)labels[n]=(n+1)+"  "+pages.optJSONObject(n).optString("title");
            new android.app.AlertDialog.Builder(app).setTitle(tr("图文教程"))
                .setItems(labels,(d,i)->showPage(i)).show();
        });
        app.grow(header,position);
        header.addView(app.button(tr("关闭"),false,v->dialog.dismiss()));
        root.addView(header,MATCH,WRAP);
        scroll=new ScrollView(app);
        content=app.box(true);
        content.setPadding(edge,app.dp(10),edge,edge);
        scroll.addView(content,MATCH,WRAP);
        root.addView(scroll,new LinearLayout.LayoutParams(MATCH,0,1));
        var nav=app.box(false);
        nav.setPadding(edge,app.dp(10),edge,app.dp(16));
        previous=app.button(tr("上一步"),false,v->showPage(index-1));
        next=app.button(tr("下一步"),true,v->{
            if(index==pages.length()-1)dialog.dismiss();else showPage(index+1);
        });
        app.grow(nav,previous);app.gap(nav,10);app.grow(nav,next);
        root.addView(nav,MATCH,WRAP);
        dialog.setContentView(root);
    }

    private String target;
    void open(String topic){
        target=topic;
        int start=0;
        for(int i=0;i<pages.length() && target!=null;i++){
            var tips=pages.optJSONObject(i).optJSONArray("help");
            if(tips!=null)for(int n=0;n<tips.length();n++){
                if(target.equals(tips.optJSONObject(n).optString("open")))start=i;
            }
        }
        dialog.setOnDismissListener(ignored->{app.guideWindow=null;});
        app.guideWindow=dialog;
        dialog.show();
        dialog.getWindow().setLayout(MATCH,MATCH);
        showPage(start);
    }

    void showPage(int number){
        if(number<0 || number>=pages.length())return;
        index=number;
        var page=pages.optJSONObject(number);
        position.setText(tr("图文教程   ")+(number+1)+" / "+pages.length()+"  ▾");
        previous.setEnabled(index>0);
        previous.setAlpha(index>0?1:.4f);
        next.setText(number==pages.length()-1?tr("完成"):tr("下一步"));
        content.removeAllViews();
        content.addView(app.text(page.optString("title"),23,WHITE,true),app.lp(MATCH,WRAP,0));
        var topics=page.optJSONArray("help");
        String focus=target;
        target=null;
        if(focus!=null && topics!=null)for(int i=0;i<topics.length();i++){
            var topic=topics.optJSONObject(i);
            if(!focus.equals(topic.optString("open")))continue;
            var title=app.text(topic.optString("title"),18,MINT,true);
            title.setTag("guide:"+focus);
            content.addView(title,app.lp(MATCH,WRAP,16));
            var solution=app.text(topic.optString("body"),16,WHITE,false);
            solution.setLineSpacing(app.dp(4),1);
            content.addView(solution,app.lp(MATCH,WRAP,10));
            String shot=switch(focus){
                case "direct" -> "direct";
                case "firewall" -> "firewall";
                case "tailscale","dns" -> "tailscale";
                case "screen" -> "step-0";
                default -> page.optString("image");
            };
            addScreenshot(shot,topic.optString("title"));
        }
        String body=page.optString("body");
        if(page.has("android"))body+="\n\n"+page.optString("android");
        var copy=app.text(body,15,WHITE,false);
        copy.setLineSpacing(app.dp(4),1);
        content.addView(copy,app.lp(MATCH,WRAP,14));
        var actions=page.optJSONArray("actions");
        for(int n=0;n<actions.length();n++){
            String key=actions.optString(n);
            if((app.live || app.offline!=null || app.desktop!=null) && (key.equals("scan") || key.equals("photo")))continue;
            String title=switch(key){
                case "scan" -> tr("扫描配对码");
                case "photo" -> tr("从相册识别");
                case "settings" -> tr("打开本机设置");
                case "dns" -> tr("打开 DNS 控制台 ↗");
                case "tailscale" -> tr("下载 Tailscale ↗");
                case "source" -> tr("查看源码与安装步骤 ↗");
                case "releases" -> tr("下载最新安装包 ↗");
                default -> null;
            };
            if(title!=null)content.addView(app.button(title,false,v->action(key)),app.lp(MATCH,WRAP,10));
        }
        if(topics!=null && topics.length()>(focus==null?0:1)){
            content.addView(app.text(tr("权限与常见问题"),17,WHITE,true),app.lp(MATCH,WRAP,20));
            for(int i=0;i<topics.length();i++){
                var topic=topics.optJSONObject(i);
                if(topic.optString("open").equals(focus))continue;
                String label=topic.optString("title");
                var details=app.text(topic.optString("body"),15,WHITE,false);
                details.setLineSpacing(app.dp(4),1);
                details.setVisibility(View.GONE);
                var toggle=app.button("＋  "+label,false,v->{
                    boolean show=details.getVisibility()!=View.VISIBLE;
                    details.setVisibility(show?View.VISIBLE:View.GONE);
                    ((TextView)v).setText((show?"−  ":"＋  ")+label);
                });
                toggle.setSingleLine(false);
                toggle.setMaxLines(3);
                toggle.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
                content.addView(toggle,app.lp(MATCH,WRAP,9));
                content.addView(details,app.lp(MATCH,WRAP,10));
            }
        }
        if(focus==null)addScreenshot(page.optString("image"),page.optString("title"));
        var more=page.optJSONArray("examples");
        if(focus==null && more!=null)for(int i=0;i<more.length();i++) {
            String key=more.optString(i);
            String name=key.equals("tailscale")?"Tailscale":tr("IP 直连");
            content.addView(app.text(name,17,WHITE,true),app.lp(MATCH,WRAP,22));
            addScreenshot(key,name);
        }
        scroll.post(()->scroll.scrollTo(0,0));
    }

    private void addScreenshot(String fileName,String title){
        var image=new ImageView(app);
        image.setContentDescription(tr("操作截图 · ")+title);
        image.setAdjustViewBounds(true);
        try(var file=app.getAssets().open((Language.english()?"guide/en/":"guide/")+fileName+".png")){
            image.setImageBitmap(BitmapFactory.decodeStream(file));
            content.addView(image,app.lp(MATCH,WRAP,16));
        }catch(IOException e){
            content.addView(app.button(tr("在线图文教程"),false,v->app.onlineGuide()),app.lp(MATCH,WRAP,10));
        }
    }

    private void action(String key){
        switch(key){
            case "scan": dialog.dismiss();app.scan();return;
            case "photo": dialog.dismiss();app.pickImage();return;
            case "settings": openSettings(app);return;
        }
        String url=switch(key){
            case "tailscale" -> "https://tailscale.com/download";
            case "dns" -> "https://login.tailscale.com/admin/dns";
            case "source" -> Language.english()?"https://github.com/kisara115522/Skydive-Mobile":"https://github.com/kisara115522/Skydive-Mobile/blob/main/README.zh-CN.md";
            case "releases" -> "https://github.com/kisara115522/Skydive-Mobile/releases";
            default -> null;
        };
        if(url!=null)try {app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}
        catch(android.content.ActivityNotFoundException e){app.toast(tr("请在浏览器打开 ")+url);}
    }

    static void openSettings(MainActivity app){
        try {app.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                        Uri.fromParts("package",app.getPackageName(),null)));}
        catch(android.content.ActivityNotFoundException e){app.toast(tr("系统设置 → 应用 → Skydive Mobile → 权限"));}
    }
}
