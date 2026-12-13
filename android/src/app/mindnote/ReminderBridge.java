package app.mindnote;

import android.webkit.JavascriptInterface;

public final class ReminderBridge {
    private final MainActivity activity;

    ReminderBridge(MainActivity activity) { this.activity = activity; }

    @JavascriptInterface public boolean replace(String payload) {
        return TodoWidget.replaceReminders(activity.getApplicationContext(), payload);
    }

    @JavascriptInterface public String widgetCompletions() {
        return TodoWidget.completions(activity.getApplicationContext());
    }

    @JavascriptInterface public boolean publishWidget(String tasks, String acknowledged) {
        return TodoWidget.publish(activity.getApplicationContext(), tasks, acknowledged);
    }

    @JavascriptInterface public String status() {
        return "{\"notifications\":" + ReminderReceiver.notificationsAllowed(activity)
                + ",\"exact\":" + ReminderReceiver.exactAllowed(activity)
                + ",\"fullscreen\":" + ReminderReceiver.fullScreenAllowed(activity) + "}";
    }

    @JavascriptInterface public boolean consumeOpenTodos() {
        return activity.consumeOpenTodos();
    }

    @JavascriptInterface public void openSettings(String type) {
        activity.runOnUiThread(() -> activity.openReminderSettings(type));
    }
}
