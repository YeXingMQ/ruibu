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

import java.util.Calendar;
import java.util.HashMap;
import java.util.Iterator;

/** Keeps the launcher working even when the WebView is closed. */
public final class TodoWidget extends AppWidgetProvider {
    private static final String COMPLETE = "app.mindnote.WIDGET_COMPLETE";
    private static final String INCREASE = "app.mindnote.WIDGET_INCREASE";
    private static final String DECREASE = "app.mindnote.WIDGET_DECREASE";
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

    // Old installations queued a completion timestamp. New widgets queue the final
    // progress per local day so retrying after a crash cannot count a step twice.
    private static JSONArray changes(JSONObject queue, String id) throws JSONException {
        JSONArray events = queue.optJSONArray(id);
        if (events != null) return events;
        events = new JSONArray();
        if (queue.has(id)) events.put(new JSONArray().put(queue.getLong(id)).put(-1));
        return events;
    }

    static synchronized boolean replaceReminders(Context context, String payload) {
        JSONObject pending = pending(context);
        if (pending.length() == 0) return ReminderReceiver.replace(context, payload);
        // A tap can finish a goal between WebView's last snapshot and this call.
        try {
            JSONArray tasks = new JSONArray(payload), live = new JSONArray();
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject task = tasks.getJSONObject(i);
                JSONArray events = changes(pending, task.getString("id"));
                if (events.length() == 0 || events.getJSONArray(events.length()-1).getInt(1) >= 0)
                    live.put(task);
            }
            return ReminderReceiver.replace(context, live.toString());
        } catch (JSONException invalid) { return false; }
    }

    static synchronized boolean publish(Context context, String tasks, String acknowledged) {
        SharedPreferences prefs = prefs(context);
        JSONObject pending = pending(context);
        try {
            JSONObject ack = new JSONObject(acknowledged);
            Iterator<String> ids = ack.keys();
            while (ids.hasNext()) {
                String id = ids.next();
                if (pending.has(id) && pending.get(id).toString().equals(ack.get(id).toString()))
                    pending.remove(id);
            }
            HashMap<String, JSONObject> local = new HashMap<>();
            if (pending.length() > 0) {
                JSONArray previous = items(context);
                for (int i = 0; i < previous.length(); i++) {
                    JSONObject task = previous.getJSONObject(i);
                    local.put(task.getString("id"), task);
                }
            }
            JSONArray submitted = new JSONArray(tasks), visible = new JSONArray();
            for (int i = 0; i < submitted.length(); i++) {
                JSONObject item = submitted.getJSONObject(i);
                String id = item.optString("id");
                if (!id.matches("[A-Za-z0-9_-]{1,80}")) continue;
                if (pending.has(id)) item = local.get(id);
                if (item != null) visible.put(item);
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

    private static boolean sameDay(long a, long b) {
        Calendar left = Calendar.getInstance(), right = Calendar.getInstance();
        left.setTimeInMillis(a);
        right.setTimeInMillis(b);
        return left.get(Calendar.YEAR) == right.get(Calendar.YEAR)
                && left.get(Calendar.DAY_OF_YEAR) == right.get(Calendar.DAY_OF_YEAR);
    }

    private static synchronized boolean adjust(Context context, String id, int delta) {
        JSONArray previous = items(context), remaining = new JSONArray();
        JSONObject pending = pending(context);
        boolean found = false, completed = false;
        try {
            for (int i = 0; i < previous.length(); i++) {
                JSONObject item = previous.getJSONObject(i);
                if (id.equals(item.optString("id"))) {
                    found = true;
                    int target = item.optInt("target"), progress = item.optInt("progress") + delta;
                    if (delta != 0 && (target <= 0 || progress < 0 || progress > target)) return false;
                    completed = delta == 0 || progress == target;
                    long time = Math.max(System.currentTimeMillis(), item.optLong("updatedAt") + 1);
                    JSONArray events = changes(pending, id);
                    int index = events.length();
                    if (index > 0 && sameDay(time, events.getJSONArray(index-1).getLong(0))) index--;
                    events.put(index, new JSONArray().put(time).put(completed ? -1 : progress));
                    pending.put(id, events);
                    if (completed) continue;
                    item.put("progress", progress).put("updatedAt", time);
                }
                remaining.put(item);
            }
        } catch (JSONException invalid) { return false; }
        if (!found || !prefs(context).edit().putString(ITEMS, remaining.toString())
                .putString(PENDING, pending.toString()).commit()) return false;
        if (completed) ReminderReceiver.cancelTask(context, id);
        return true;
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (COMPLETE.equals(action) || INCREASE.equals(action) || DECREASE.equals(action)) {
            String id = intent.getData() == null ? "" : intent.getData().getSchemeSpecificPart();
            if (adjust(context, id, COMPLETE.equals(action) ? 0 : INCREASE.equals(action) ? 1 : -1)) {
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

    private static PendingIntent action(Context context, String id, String action) {
        Intent intent = new Intent(context, TodoWidget.class).setAction(action)
                .setData(Uri.fromParts("ruibu-widget", id, null));
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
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
            int target = task.optInt("target"), value = task.optInt("progress");
            String shortDate = date.length() == 10 ? date.substring(5).replace('-', '/') : "";
            row.setTextViewText(R.id.widget_task, title);
            row.setTextViewText(R.id.widget_date, shortDate);
            row.setViewVisibility(R.id.widget_date, target == 0 && !shortDate.isEmpty() ? View.VISIBLE : View.GONE);
            row.setContentDescription(R.id.widget_check, "完成待办 " + title);
            row.setOnClickPendingIntent(R.id.widget_task, open);
            row.setOnClickPendingIntent(R.id.widget_check, action(context, id, COMPLETE));
            if (target > 0) {
                row.setViewVisibility(R.id.widget_progress, View.VISIBLE);
                row.setTextViewText(R.id.widget_progress, value + "/" + target + task.optString("unit")
                        + (shortDate.isEmpty() ? "" : " · " + shortDate));
                row.setOnClickPendingIntent(R.id.widget_progress, open);
                row.setViewVisibility(R.id.widget_minus, View.VISIBLE);
                row.setViewVisibility(R.id.widget_plus, View.VISIBLE);
                row.setContentDescription(R.id.widget_minus, title + " 减一" + task.optString("unit"));
                row.setContentDescription(R.id.widget_plus, title + " 加一" + task.optString("unit"));
                if (value == 0) row.setTextColor(R.id.widget_minus, 0xffb5bdb9);
                else row.setOnClickPendingIntent(R.id.widget_minus, action(context, id, DECREASE));
                row.setOnClickPendingIntent(R.id.widget_plus, action(context, id, INCREASE));
            }
            view.addView(R.id.widget_rows, row);
        }
        manager.updateAppWidget(provider, view);
    }
}
