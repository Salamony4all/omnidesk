package io.github.kisara115522.diverelay;

import android.content.Context;
import org.json.JSONObject;
import java.util.Scanner;

/** One local preference and the shared English display catalog. */
final class Language {
    private static volatile JSONObject catalog;
    private static volatile boolean english;
    private static final java.util.Map<String,String> topics=new java.util.HashMap<>();

    static String guideTopic(String message,String fallback) {
        if(message==null)return fallback;
        String match=topics.get(message);
        if(match!=null)return match;
        if(message.startsWith(tr("已关闭登录会话。")))return "login";
        return fallback;
    }

    static void initialize(Context app) {
        if(catalog==null){
            try(Scanner input=new Scanner(app.getAssets().open("guide/English.json"),"UTF-8")){
                catalog=new JSONObject(input.useDelimiter("\\A").next());
                try(Scanner source=new Scanner(app.getAssets().open("guide/Issues.json"),"UTF-8")){
                    JSONObject issues=new JSONObject(source.useDelimiter("\\A").next());
                    for(var it=issues.keys();it.hasNext();){
                        String topic=it.next();
                        var entries=issues.getJSONArray(topic);
                        for(int n=0;n<entries.length();n++){
                            String key=entries.getString(n);
                            topics.put(key,topic);
                            topics.put(catalog.optString(key,key),topic);
                        }
                    }
                }
            }catch(Exception e){
                android.util.Log.e("SkydiveMobile","Localization catalog unavailable");
            }
        }
        String preference=selection(app);
        english="en".equals(preference) || ("system".equals(preference) &&
            !"zh".equals(app.getResources().getConfiguration().getLocales().get(0).getLanguage()));
    }

    static String selection(Context app) {
        return app.getSharedPreferences("display",Context.MODE_PRIVATE).getString("language","system");
    }

    static void select(Context app,String value) {
        if(!"zh".equals(value) && !"en".equals(value) && !"system".equals(value))return;
        app.getSharedPreferences("display",Context.MODE_PRIVATE).edit().putString("language",value).apply();
        initialize(app);
    }

    static boolean english(){return english;}
    static String tr(String source){
        JSONObject current=catalog;
        return english && current!=null ? current.optString(source,source) : source;
    }
}
