package app.mindnote;

import android.app.Notification;
import android.content.Context;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/** Local, opt-in review queue. No history scan, no raw text, no network, no Android backups. */
public final class PaymentListener extends NotificationListenerService {
    private static final Executor WORK = Executors.newSingleThreadExecutor();
    private static final String INBOX = "payment-inbox.json";
    private static final int LIMIT = 100;

    private static AtomicFile file(Context context) {
        return new AtomicFile(new File(context.getNoBackupFilesDir(), INBOX));
    }

    private static JSONObject read(Context context) throws JSONException, IOException {
        AtomicFile store = file(context);
        if (!store.getBaseFile().exists() && !new File(store.getBaseFile() + ".bak").exists())
            return new JSONObject();
        return new JSONObject(new String(store.readFully(), StandardCharsets.UTF_8));
    }

    private static boolean save(Context context, JSONObject data) {
        AtomicFile store = file(context);
        FileOutputStream stream = null;
        try {
            stream = store.startWrite();
            stream.write(data.toString().getBytes(StandardCharsets.UTF_8));
            store.finishWrite(stream);
            return true;
        } catch (IOException failed) {
            if (stream != null) store.failWrite(stream);
            return false;
        }
    }

    static synchronized boolean enable(Context context) {
        try {
            if (read(context).has("since")) return true;
            return save(context, new JSONObject().put("since", System.currentTimeMillis())
                    .put("pending", new JSONArray()).put("recent", new JSONArray()));
        } catch (JSONException | IOException invalid) { return false; }
    }

    static synchronized boolean disable(Context context) {
        AtomicFile store = file(context);
        store.delete();
        return !store.getBaseFile().exists();
    }

    static synchronized String snapshot(Context context, boolean granted) {
        try {
            JSONObject state = read(context);
            return new JSONObject().put("enabled", state.has("since")).put("granted", granted)
                    .put("pending", state.optJSONArray("pending")).toString();
        } catch (JSONException | IOException invalid) { return "{}"; }
    }

    static synchronized boolean dismiss(Context context, String id) {
        try {
            JSONObject state = read(context);
            JSONArray pending = state.optJSONArray("pending");
            if (pending == null) return false;
            for (int i = 0; i < pending.length(); i++) {
                if (pending.getJSONObject(i).getString("id").equals(id)) {
                    pending.remove(i);
                    return save(context, state);
                }
            }
            return true;
        } catch (JSONException | IOException invalid) { return false; }
    }

    private static String hash(String key) throws NoSuchAlgorithmException {
        byte[] bytes = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < 16; i++) {
            result.append(Character.forDigit((bytes[i] & 0xf0) >> 4, 16));
            result.append(Character.forDigit(bytes[i] & 0x0f, 16));
        }
        return result.toString();
    }

    private static String text(Bundle extras, String field) {
        CharSequence value = extras.getCharSequence(field);
        return value == null ? "" : value.toString();
    }

    private static synchronized boolean collect(Context context, StatusBarNotification notice) {
        try {
            JSONObject state = read(context);
            long time = notice.getPostTime();
            if (!state.has("since") || time < state.getLong("since")) return false;
            Notification n = notice.getNotification();
            if (n.extras == null || (n.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0)
                return false;
            String body = text(n.extras, Notification.EXTRA_BIG_TEXT);
            if (body.isEmpty()) body = text(n.extras, Notification.EXTRA_TEXT);
            PaymentParser payment = PaymentParser.parse(notice.getPackageName(), text(n.extras, Notification.EXTRA_TITLE), body);
            if (payment == null) return false;

            // Updated notifications usually reuse a key. Do not collapse two independent same-value payments.
            String fingerprint = hash(notice.getKey() + ":" + payment.kind + ":" + payment.cents);
            JSONArray recent = state.getJSONArray("recent"), pending = state.getJSONArray("pending");
            for (int i = recent.length() - 1; i >= 0; i--) {
                JSONArray pair = recent.getJSONArray(i);
                if (fingerprint.equals(pair.getString(0)) && Math.abs(time - pair.getLong(1)) < 30000) return false;
            }
            if (pending.length() >= LIMIT) return false;
            recent.put(new JSONArray().put(fingerprint).put(time));
            if (recent.length() > 2 * LIMIT) recent.remove(0);
            String date = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date(time));
            String id = "notice-" + hash(fingerprint + ":" + time);
            pending.put(new JSONObject().put("id", id).put("date", date).put("source", payment.source)
                    .put("kind", payment.kind).put("cents", payment.cents));
            return save(context, state);
        } catch (JSONException | IOException | NoSuchAlgorithmException | RuntimeException malformed) {
            return false;
        }
    }

    @Override public void onNotificationPosted(StatusBarNotification notice) {
        if (notice == null || !PaymentParser.supported(notice.getPackageName())) return;
        Context context = getApplicationContext();
        WORK.execute(() -> {
            if (collect(context, notice)) MainActivity.refreshPayments();
        });
    }
}
