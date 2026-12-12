package app.mindnote;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.*;
import java.nio.charset.StandardCharsets;

/** Stage only app-generated text in private cache, then let the user choose the destination. */
public final class ExportBridge {
    static final int REQUEST = 1003;
    private final Activity activity;
    private File pending;
    private Writer writer;
    private String name;

    ExportBridge(Activity activity) { this.activity = activity; }

    @JavascriptInterface public synchronized boolean begin(String filename) {
        if (pending != null || filename == null || !filename.matches("MEMORY\\.md|(mindnote-backup|ruibu-ledger)-[0-9-]+\\.json|[^/\\\\]{1,160}\\.canvas")) return false;
        try {
            name = filename;
            pending = File.createTempFile("ruibu-", ".tmp", activity.getCacheDir());
            writer = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(pending), StandardCharsets.UTF_8));
            return true;
        } catch (IOException error) { cancel(); return false; }
    }

    @JavascriptInterface public synchronized boolean append(String chunk) {
        if (writer == null || chunk == null || chunk.length() > 65536) return false;
        try { writer.write(chunk); return true; }
        catch (IOException error) { cancel(); return false; }
    }

    @JavascriptInterface public synchronized void finish() {
        if (writer == null) return;
        try { writer.close(); writer = null; }
        catch (IOException error) { cancel(); notifyUser("导出失败，请检查本机空间"); return; }
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) { cancel(); return; }
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(name.endsWith(".md") ? "text/markdown" : "application/json");
            intent.putExtra(Intent.EXTRA_TITLE, name);
            try { activity.startActivityForResult(intent, REQUEST); }
            catch (RuntimeException error) { cancel(); notifyUser("无法打开系统文件选择器"); }
        });
    }

    synchronized void cancel() {
        if (writer != null) try { writer.close(); } catch (IOException ignored) { }
        writer = null;
        if (pending != null) pending.delete();
        pending = null;
    }

    synchronized void complete(Uri uri) {
        if (pending == null || writer != null) return;
        if (uri == null || !"content".equals(uri.getScheme())) { cancel(); return; }
        File source = pending;
        pending = null;
        new Thread(() -> {
            try {
                try (InputStream in = new FileInputStream(source);
                     OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException("No destination");
                    byte[] buffer = new byte[65536];
                    int size;
                    while ((size = in.read(buffer)) != -1) out.write(buffer, 0, size);
                }
                notifyUser("已保存文件");
            } catch (IOException | RuntimeException error) {
                notifyUser("保存失败，请重试");
            } finally { source.delete(); }
        }, "ruibu-export").start();
    }

    private void notifyUser(String text) {
        activity.runOnUiThread(() -> Toast.makeText(activity.getApplicationContext(), text, Toast.LENGTH_SHORT).show());
    }
}
