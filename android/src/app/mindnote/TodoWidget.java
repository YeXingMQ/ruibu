package app.mindnote;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;

/** Keeps the launcher working even when the WebView is closed. */
public final class TodoWidget extends AppWidgetProvider {
    private static final String COMPLETE = "app.mindnote.WIDGET_COMPLETE";
    private static final String ITEMS = "items";
    private static final String PENDING = "completions";

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("todo-widget", Context.MODE_PRIVATE);
    }

    private static JSONArray items(Context context) {
        try { return new JSONArray(prefs(context).getString(ITEMS, "[]")); }
        catch (JSONException invalid) { return new JSONArray(); }
    }

    private static JSONObject pending(Context context) {
        try { return new JSONObject(prefs(context).getString(PENDING, "{}")); }
        catch (JSONException invalid) { return new JSONObject(); }
    }

    static synchronized String completions(Context context) {
        return pending(context).toString();
    }

    static synchronized boolean publish(Context context, String tasks, String acknowledged) {
        SharedPreferences prefs = prefs(context);
        JSONObject pending = pending(context);
        try {
            JSONObject ack = new JSONObject(acknowledged);
            Iterator<String> ids = ack.keys();
            while (ids.hasNext()) {
                String id = ids.next();
                if (pending.has(id) && pending.optLong(id) == ack.optLong(id)) pending.remove(id);
            }
            JSONArray submitted = new JSONArray(tasks), visible = new JSONArray();
            for (int i = 0; i < submitted.length(); i++) {
                JSONObject item = submitted.getJSONObject(i);
                String id = item.optString("id");
                if (id.matches("[A-Za-z0-9_-]{1,80}") && !pending.has(id)) visible.put(item);
            }
            String next = visible.toString(), queued = pending.toString();
            if (next.equals(prefs.getString(ITEMS, "[]")) && queued.equals(prefs.getString(PENDING, "{}"))) return true;
            if (!prefs.edit().putString(ITEMS, next).putString(PENDING, queued).commit()) return false;
        } catch (JSONException invalid) {
            return false;
        }
        updateAll(context);
        return true;
    }

    private static synchronized boolean complete(Context context, String id) {
        JSONArray previous = items(context), remaining = new JSONArray();
        boolean found = false;
        for (int i = 0; i < previous.length(); i++) {
            JSONObject item = previous.optJSONObject(i);
            if (item == null) continue;
            if (id.equals(item.optString("id"))) found = true;
            else remaining.put(item);
        }
        if (!found) return false;
        JSONObject pending = pending(context);
        try { pending.put(id, System.currentTimeMillis()); }
        catch (JSONException invalid) { return false; }
        return prefs(context).edit().putString(ITEMS, remaining.toString())
                .putString(PENDING, pending.toString()).commit();
    }

    @Override public void onReceive(Context context, Intent intent) {
        if (COMPLETE.equals(intent.getAction())) {
            String id = intent.getData() == null ? "" : intent.getData().getSchemeSpecificPart();
            if (complete(context, id)) {
                ReminderReceiver.cancelTask(context, id);
                updateAll(context);
                MainActivity.refreshTodosFromWidget();
            }
            return;
        }
        super.onReceive(context, intent);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        updateAll(context);
    }

    private static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, TodoWidget.class);
        if (manager.getAppWidgetIds(provider).length == 0) return;
        Intent openIntent = new Intent(context, MainActivity.class).putExtra(ReminderReceiver.OPEN_TODOS, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 501, openIntent, PendingIntent.FLAG_IMMUTABLE);
        String pkg = context.getPackageName();
        RemoteViews view = new RemoteViews(pkg, R.layout.todo_widget);
        JSONArray tasks = items(context);
        view.setOnClickPendingIntent(R.id.widget_title, open);
        view.setOnClickPendingIntent(R.id.widget_empty, open);
        view.setTextViewText(R.id.widget_title, "RUIBU · " + tasks.length() + " 项待办");
        view.setViewVisibility(R.id.widget_empty, tasks.length() == 0 ? View.VISIBLE : View.GONE);
        view.removeAllViews(R.id.widget_rows);
        for (int i = 0; i < Math.min(3, tasks.length()); i++) {
            JSONObject task = tasks.optJSONObject(i);
            if (task == null) continue;
            String id = task.optString("id"), title = task.optString("title"), date = task.optString("date");
            RemoteViews row = new RemoteViews(pkg, R.layout.todo_widget_row);
            row.setTextViewText(R.id.widget_task, title);
            row.setTextViewText(R.id.widget_date, date.length() == 10 ? date.substring(5).replace('-', '/') : "");
            row.setViewVisibility(R.id.widget_date, date.length() == 10 ? View.VISIBLE : View.GONE);
            row.setContentDescription(R.id.widget_check, "完成待办 " + title);
            row.setOnClickPendingIntent(R.id.widget_task, open);
            Intent intent = new Intent(context, TodoWidget.class).setAction(COMPLETE)
                    .setData(Uri.fromParts("ruibu-widget", id, null));
            row.setOnClickPendingIntent(R.id.widget_check,
                    PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE));
            view.addView(R.id.widget_rows, row);
        }
        manager.updateAppWidget(provider, view);
    }
}
