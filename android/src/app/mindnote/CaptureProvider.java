package app.mindnote;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Camera output and read-only note shares, accessible only via individual URI grants. */
public class CaptureProvider extends ContentProvider {
    static File directory(Context context) {
        return new File(context.getCacheDir(), "capture");
    }

    static File fileFor(Context context, Uri uri) {
        String name = uri.getLastPathSegment();
        if (uri.getPathSegments().size() != 1 || name == null || !name.matches("(?:[0-9a-f]{32}\\.jpg|share-[0-9a-f]{32}\\.(?:jpg|pdf))")) {
            throw new IllegalArgumentException("Invalid capture URI");
        }
        return new File(directory(context), name);
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) {
        return fileFor(getContext(), uri).getName().endsWith(".pdf") ? "application/pdf" : "image/jpeg";
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = fileFor(getContext(), uri);
        if (file.getName().startsWith("share-") && !"r".equals(mode)) {
            throw new FileNotFoundException("Read-only image");
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.parseMode(mode));
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File file = fileFor(getContext(), uri);
        String[] columns = projection == null
                ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) {
                String name = file.getName();
                if (name.endsWith(".pdf")) row.add("RUIBU-" + file.lastModified() + ".pdf");
                else row.add(name.startsWith("share-") ? name : "photo.jpg");
            }
            else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }
}
