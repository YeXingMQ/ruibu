package app.mindnote;

import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

/** A system grant alone does not enable collection. Require a separate native opt-in. */
public final class PaymentBridge {
    private final MainActivity activity;
    private final ComponentName listener;

    PaymentBridge(MainActivity activity) {
        this.activity = activity;
        listener = new ComponentName(activity, PaymentListener.class);
    }

    private boolean granted() {
        try {
            if (Build.VERSION.SDK_INT >= 27)
                return activity.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(listener);
            String enabled = Settings.Secure.getString(activity.getContentResolver(), "enabled_notification_listeners");
            if (enabled != null) {
                for (String item : enabled.split(":"))
                    if (listener.equals(ComponentName.unflattenFromString(item))) return true;
            }
        } catch (SecurityException ignored) { }
        return false;
    }

    @JavascriptInterface public String snapshot() {
        return PaymentListener.snapshot(activity, granted());
    }

    @JavascriptInterface public boolean dismiss(String id) {
        return PaymentListener.dismiss(activity, id);
    }

    @JavascriptInterface public boolean disable() {
        return PaymentListener.disable(activity);
    }

    @JavascriptInterface public void request() {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            new AlertDialog.Builder(activity)
                    .setTitle("开启支付通知辅助记账？")
                    .setMessage("安卓的通知使用权可读取所有应用的通知。RUIBU 只处理微信和支付宝新发的明确收付款通知，不读取历史。\n\n"
                            + "仅在本机暂存日期、来源、收支方向、金额和去重标识，不保存原文，不发送给 AI。核对后才记入账本。\n\n"
                            + "可在收支页关闭并清空候选，在系统设置撤销通知使用权。")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("同意开启", (dialog, which) -> {
                        if (!PaymentListener.enable(activity)) {
                            Toast.makeText(activity, "无法开启，请检查本机存储空间", Toast.LENGTH_SHORT).show();
                            return;
                        }
                        MainActivity.refreshPayments();
                        if (!granted()) settings();
                    }).show();
        });
    }

    @JavascriptInterface public void settings() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 30) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                            .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, listener.flattenToString()));
                    return;
                } catch (ActivityNotFoundException | SecurityException ignored) { }
            }
            try { activity.startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
            catch (ActivityNotFoundException | SecurityException unavailable) {
                Toast.makeText(activity, "请在系统设置里搜索「通知使用权」", Toast.LENGTH_LONG).show();
            }
        });
    }
}
