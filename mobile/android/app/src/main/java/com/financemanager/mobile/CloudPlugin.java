package com.financemanager.mobile;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Excel file the app keeps up to date. You pick or create it with Android's own file screen, so it can be in
 * Google Drive (the Drive app uploads it), on the phone, or anywhere else Android offers. The app gets access to
 * that one file only.
 */
@CapacitorPlugin(name = "Cloud")
public class CloudPlugin extends Plugin {
    static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String P = "fm_file";
    private static final int MAX = 30 * 1024 * 1024;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private SharedPreferences prefs() { return getContext().getSharedPreferences(P, Context.MODE_PRIVATE); }

    private Uri file() {
        String s = prefs().getString("uri", "");
        return s.isEmpty() ? null : Uri.parse(s);
    }

    private boolean canWrite(Uri u) {
        for (android.content.UriPermission p : getContext().getContentResolver().getPersistedUriPermissions())
            if (p.getUri().equals(u) && p.isWritePermission()) return true;
        return false;
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("plat", "android");
        JSObject f = new JSObject();
        Uri u = file();
        f.put("set", u != null);
        f.put("ok", u != null && canWrite(u));
        f.put("name", prefs().getString("name", ""));
        f.put("where", prefs().getString("where", ""));
        r.put("file", f);
        call.resolve(r);
    }

    /** mode "create": make a new Excel file (pick Drive in the menu); "open": choose an existing one. */
    @PluginMethod
    public void pickFile(PluginCall call) {
        boolean create = "create".equals(call.getString("mode", "open"));
        Intent i = new Intent(create ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(XLSX)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        if (create) i.putExtra(Intent.EXTRA_TITLE, "Finance.xlsx");
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("cancelled", "CANCELLED");
            return;
        }
        Uri u = result.getData().getData();
        ContentResolver cr = getContext().getContentResolver();
        try {
            cr.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            call.reject("The app can't keep access to that file. Pick it from Google Drive or your phone's storage.", "FILE");
            return;
        }
        Uri old = file();
        if (old != null && !old.equals(u)) try {
            cr.releasePersistableUriPermission(old, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {}
        String name = "Finance.xlsx";
        try (Cursor c = cr.query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
        } catch (Exception ignored) {}
        String auth = u.getAuthority() == null ? "" : u.getAuthority();
        String where = auth.contains("google.android.apps.docs") ? "Google Drive" : auth.contains("externalstorage") || auth.contains("media") ? "this phone" : "";
        prefs().edit().putString("uri", u.toString()).putString("name", name).putString("where", where).apply();
        final String fname = name;
        io.execute(() -> {
            JSObject r = new JSObject();
            r.put("name", fname);
            r.put("where", where);
            try {
                byte[] b = read(u);
                if (b.length > 0) r.put("b64", Base64.encodeToString(b, Base64.NO_WRAP));
            } catch (Exception ignored) {}
            call.resolve(r);
        });
    }

    private byte[] read(Uri u) throws Exception {
        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
            if (in == null) throw new java.io.IOException("no stream");
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                b.write(buf, 0, n);
                if (b.size() > MAX) throw new java.io.IOException("The file is too big");
            }
            return b.toByteArray();
        }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        io.execute(() -> {
            Uri u = file();
            try {
                if (u == null || !canWrite(u)) throw new SecurityException();
                JSObject r = new JSObject();
                r.put("b64", Base64.encodeToString(read(u), Base64.NO_WRAP));
                call.resolve(r);
            } catch (SecurityException e) {
                call.reject("The app lost access to the Excel file. Choose it again.", "FILE");
            } catch (java.io.FileNotFoundException e) {
                call.reject("The Excel file is gone (deleted or moved). Choose it again or make a new one.", "FILE");
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't read the Excel file", "READ");
            }
        });
    }

    /** Replaces the whole file. "wt" truncates; providers that don't support it get "w" after an explicit truncate. */
    @PluginMethod
    public void writeFile(PluginCall call) {
        String b64 = call.getString("b64", "");
        io.execute(() -> {
            Uri u = file();
            try {
                if (u == null || !canWrite(u)) throw new SecurityException();
                byte[] data = Base64.decode(b64, Base64.NO_WRAP);
                if (data.length < 100) throw new java.io.IOException("nothing to write");
                ContentResolver cr = getContext().getContentResolver();
                OutputStream o;
                try { o = cr.openOutputStream(u, "wt"); } catch (Exception e) { o = null; }
                if (o == null) {
                    try (android.os.ParcelFileDescriptor pfd = cr.openFileDescriptor(u, "rw")) {
                        if (pfd == null) throw new java.io.IOException("no file");
                        try (java.io.FileOutputStream fo = new java.io.FileOutputStream(pfd.getFileDescriptor())) {
                            fo.getChannel().truncate(0);
                            fo.write(data);
                        }
                    }
                } else {
                    try (OutputStream out = o) { out.write(data); }
                }
                call.resolve();
            } catch (SecurityException e) {
                call.reject("The app lost access to the Excel file. Choose it again.", "FILE");
            } catch (java.io.FileNotFoundException e) {
                call.reject("The Excel file is gone (deleted or moved). Choose it again or make a new one.", "FILE");
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't write the Excel file", "WRITE");
            }
        });
    }

    @PluginMethod
    public void forgetFile(PluginCall call) {
        Uri old = file();
        if (old != null) try {
            getContext().getContentResolver().releasePersistableUriPermission(old, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {}
        prefs().edit().clear().apply();
        call.resolve();
    }
}
