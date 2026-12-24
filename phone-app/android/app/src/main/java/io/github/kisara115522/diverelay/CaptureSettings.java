package io.github.kisara115522.diverelay;

import static io.github.kisara115522.diverelay.Language.tr;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.view.Window;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.CheckBox;

/** Per-device choices are independent of pairing data and survive a Mac change. */
final class CaptureSettings {
    enum Page { HOME, DESKTOP, LOGIN }
    private final SharedPreferences preferences;

    CaptureSettings(Context context) {
        preferences=context.getSharedPreferences("screenCapture",Context.MODE_PRIVATE);
    }

    boolean allowed(Page page) {return preferences.getBoolean(page.name(),false);}

    static void apply(Window window,boolean enabled){
        if(enabled)window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    void save(boolean home,boolean desktop,boolean login){
        preferences.edit().putBoolean(Page.HOME.name(),home)
            .putBoolean(Page.DESKTOP.name(),desktop).putBoolean(Page.LOGIN.name(),login).apply();
    }

    void open(MainActivity app) {
        LinearLayout choices=app.box(true);
        choices.setPadding(app.dp(20),app.dp(8),app.dp(20),app.dp(4));
        String[] names={tr("已配对的首页"),tr("远程桌面（含断线画面）"),tr("Mac 登录窗口")};
        CheckBox[] items=new CheckBox[names.length];
        for(Page page:Page.values()){
            CheckBox box=new CheckBox(app);
            items[page.ordinal()]=box;
            box.setText(names[page.ordinal()]);
            box.setTextSize(16);
            box.setChecked(allowed(page));
            box.setMinHeight(app.dp(48));
            choices.addView(box);
        }
        new AlertDialog.Builder(app)
            .setTitle(tr("截屏与录屏"))
            .setMessage(tr("勾选允许截屏和录屏的页面。投屏或共享手机屏幕时，这些页面也可能显示设备信息、桌面和登录内容。"))
            .setView(choices)
            .setPositiveButton(tr("保存"),(dialog,which)->{
                save(items[0].isChecked(),items[1].isChecked(),items[2].isChecked());
                if(!app.live && !app.connecting && app.offline==null)
                    apply(app.getWindow(),!app.homeKnown || allowed(Page.HOME));
            })
            .setNegativeButton(tr("取消"),null).show();
    }
}
