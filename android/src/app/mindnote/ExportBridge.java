package app.mindnote;

import android.app.Activity;
import android.content.Intent;
import android.content.ClipData;
import android.util.Base64;
import java.util.ArrayList;
import java.util.UUID;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.*;
import java.nio.charset.StandardCharsets;

/** Stage exports and read-only note shares in private cache. */
public final class ExportBridge {
    static final int REQUEST = 1003;
    private final Activity activity;
    private File pending;
    private Writer writer;
    private String name;

    private final ArrayList<File> shares = new ArrayList<>();
    private OutputStream shareStream;
    private int shareBytes;

    ExportBridge(Activity activity) {
        this.activity = activity;
        File[] files = CaptureProvider.directory(activity).listFiles();
        long cutoff = System.currentTimeMillis() - 86400000L;
        if (files != null) for (File file : files) {
            if (file.getName().startsWith("share-") && file.lastModified() < cutoff) file.delete();
        }
    }

    @JavascriptInterface public synchronized void resetShare() {
        if (shareStream != null) try { shareStream.close(); } catch (IOException ignored) { }
        shareStream = null;
        shareBytes = 0;
        for (File file : shares) file.delete();
        shares.clear();
    }

    @JavascriptInterface public synchronized boolean shareChunk(String data, boolean last) {
        return appendShare(data, last, false);
    }

    @JavascriptInterface public synchronized boolean sharePdfChunk(String data, boolean last) {
        return appendShare(data, last, true);
    }

    private boolean appendShare(String data, boolean last, boolean pdf) {
        if (data == null || data.isEmpty() || data.length() > 65536) return false;
        try {
            byte[] bytes = Base64.decode(data, Base64.NO_WRAP);
            shareBytes += bytes.length;
            if (shareBytes > 64 * 1024 * 1024) throw new IOException();
            if (!shares.isEmpty() && shares.get(0).getName().endsWith(".pdf") != pdf) throw new IOException();
            if (shareStream == null) {
                if (pdf) {
                    if (!shares.isEmpty() || bytes.length < 5 ||
                            !"%PDF-".equals(new String(bytes, 0, 5, StandardCharsets.US_ASCII))) throw new IOException();
                } else if (shares.size() >= 9 || bytes.length < 3 || bytes[0] != -1 || bytes[1] != -40 || bytes[2] != -1)
                    throw new IOException();
                File dir = CaptureProvider.directory(activity);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                File file = new File(dir, "share-" + UUID.randomUUID().toString().replace("-", "") + (pdf ? ".pdf" : ".jpg"));
                shares.add(file);
                shareStream = new BufferedOutputStream(new FileOutputStream(file));
            }
            shareStream.write(bytes);
            if (last) { shareStream.close(); shareStream = null; }
            return true;
        } catch (IOException | IllegalArgumentException error) {
            resetShare();
            return false;
        }
    }

    @JavascriptInterface public synchronized boolean shareImages() {
        if (shareStream != null || shares.isEmpty()) return false;
        ArrayList<Uri> images = new ArrayList<>();
        for (File file : shares) images.add(Uri.parse("content://" + activity.getPackageName() + ".capture/" + file.getName()));
        shares.clear();
        shareBytes = 0;
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            boolean multiple = images.size() > 1;
            Intent send = new Intent(multiple ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
            send.setType(images.get(0).getLastPathSegment().endsWith(".pdf") ? "application/pdf" : "image/jpeg");
            if (multiple) send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, images);
            else send.putExtra(Intent.EXTRA_STREAM, images.get(0));
            ClipData clip = ClipData.newRawUri("RUIBU", images.get(0));
            for (int i = 1; i < images.size(); i++) clip.addItem(new ClipData.Item(images.get(i)));
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try { activity.startActivity(Intent.createChooser(send, "分享笔记")); }
            catch (RuntimeException error) { notifyUser("无法打开系统分享面板"); }
        });
        return true;
    }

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
        resetShare();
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
