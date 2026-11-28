package com.financemanager.mobile;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Automatic backup: an encrypted file in a folder you pick (rewritten after every change), and Google Drive.
 * Everything that arrives here from the app is already encrypted with your backup password.
 */
@CapacitorPlugin(name = "Cloud")
public class CloudPlugin extends Plugin {
    static final String FILE = "Finance Manager backup.fmb";
    private static final String P = "fm_folder";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall connectCall;

    @Override
    public void load() {
        consent = getActivity().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::consentDone);
    }

    private SharedPreferences prefs() { return getContext().getSharedPreferences(P, Context.MODE_PRIVATE); }

    /* ---------------- info for the setup screen ---------------- */

    @PluginMethod
    public void info(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("plat", "android");
            r.put("pkg", getContext().getPackageName());
            r.put("sha1", sha1());
            JSObject f = new JSObject();
            Uri tree = folder();
            f.put("set", tree != null);
            f.put("ok", tree != null && canWrite(tree));
            f.put("name", prefs().getString("name", ""));
            r.put("folder", f);
            r.put("drive", JSObject.fromJSONObject(DriveClient.status(getContext())));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Couldn't read the backup settings");
        }
    }

    /** SHA-1 of the certificate this app is signed with: Google needs it to recognise the app. */
    private String sha1() throws Exception {
        PackageManager pm = getContext().getPackageManager();
        Signature[] sigs;
        if (Build.VERSION.SDK_INT >= 28) {
            PackageInfo pi = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
            sigs = pi.signingInfo.getApkContentsSigners();
        } else {
            //noinspection deprecation
            sigs = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES).signatures;
        }
        byte[] d = MessageDigest.getInstance("SHA-1").digest(sigs[0].toByteArray());
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < d.length; i++) s.append(i == 0 ? "" : ":").append(String.format("%02X", d[i]));
        return s.toString();
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String u = call.getString("url", "");
        /* only Google's own setup and account pages */
        if (!(u.startsWith("https://console.cloud.google.com/") || u.startsWith("https://myaccount.google.com/"))) {
            call.reject("Not allowed");
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("No browser found");
        }
    }

    /* ---------------- the backup file in a folder you choose ---------------- */

    private Uri folder() {
        String s = prefs().getString("tree", "");
        return s.isEmpty() ? null : Uri.parse(s);
    }

    private boolean canWrite(Uri tree) {
        for (android.content.UriPermission p : getContext().getContentResolver().getPersistedUriPermissions())
            if (p.getUri().equals(tree) && p.isWritePermission()) return true;
        return false;
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, i, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("cancelled", "CANCELLED");
            return;
        }
        Uri tree = result.getData().getData();
        ContentResolver cr = getContext().getContentResolver();
        try {
            cr.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            call.reject("That folder can't be used. Pick a folder on the phone, like Documents.");
            return;
        }
        /* drop the permission for a previously chosen folder */
        Uri old = folder();
        if (old != null && !old.equals(tree)) try {
            cr.releasePersistableUriPermission(old, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {}
        DocumentFile dir = DocumentFile.fromTreeUri(getContext(), tree);
        String name = dir != null && dir.getName() != null ? dir.getName() : "the folder you chose";
        prefs().edit().putString("tree", tree.toString()).putString("name", name).apply();
        io.execute(() -> {
            JSObject r = new JSObject();
            r.put("name", name);
            try {
                DocumentFile f = dir != null ? dir.findFile(FILE) : null;
                if (f != null && f.isFile()) r.put("existing", read(f.getUri()));
            } catch (Exception ignored) {}
            call.resolve(r);
        });
    }

    private String read(Uri u) throws Exception {
        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
            if (in == null) throw new java.io.IOException("no stream");
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                b.write(buf, 0, n);
                if (b.size() > 40 * 1024 * 1024) throw new java.io.IOException("too big");
            }
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** Rewrites the backup file: written in full to a new file first, so a cut-off write never damages the old one. */
    @PluginMethod
    public void writeFile(PluginCall call) {
        String text = call.getString("text", "");
        io.execute(() -> {
            try {
                Uri tree = folder();
                if (tree == null || !canWrite(tree)) throw new SecurityException("The backup folder can't be reached. Choose it again.");
                DocumentFile dir = DocumentFile.fromTreeUri(getContext(), tree);
                if (dir == null || !dir.exists()) throw new SecurityException("The backup folder is gone. Choose it again.");
                String tmpName = "Finance Manager backup (saving).fmb";
                DocumentFile old = dir.findFile(tmpName);
                if (old != null) old.delete();
                DocumentFile tmp = dir.createFile("application/octet-stream", tmpName);
                if (tmp == null) throw new java.io.IOException("Couldn't create a file in the backup folder");
                try (OutputStream o = getContext().getContentResolver().openOutputStream(tmp.getUri(), "wt")) {
                    if (o == null) throw new java.io.IOException("no stream");
                    o.write(text.getBytes(StandardCharsets.UTF_8));
                }
                /* some file pickers add their own extension: make sure the name is exactly right */
                DocumentFile cur = dir.findFile(FILE);
                if (cur != null && !cur.delete()) throw new java.io.IOException("Couldn't replace the old backup file");
                if (!tmp.renameTo(FILE)) {
                    /* renaming isn't supported by every storage provider: write in place instead */
                    DocumentFile f = dir.createFile("application/octet-stream", FILE);
                    if (f == null) throw new java.io.IOException("Couldn't write the backup file");
                    try (OutputStream o = getContext().getContentResolver().openOutputStream(f.getUri(), "wt")) {
                        if (o == null) throw new java.io.IOException("no stream");
                        o.write(text.getBytes(StandardCharsets.UTF_8));
                    }
                    tmp.delete();
                }
                prefs().edit().putLong("at", System.currentTimeMillis()).apply();
                call.resolve();
            } catch (SecurityException e) {
                call.reject(e.getMessage(), "FOLDER");
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't write the backup file");
            }
        });
    }

    @PluginMethod
    public void forgetFolder(PluginCall call) {
        Uri old = folder();
        if (old != null) try {
            getContext().getContentResolver().releasePersistableUriPermission(old, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {}
        prefs().edit().clear().apply();
        call.resolve();
    }

    /* ---------------- Google Drive ---------------- */

    @PluginMethod
    public void driveConnect(PluginCall call) {
        Identity.getAuthorizationClient(getActivity()).authorize(DriveClient.request())
            .addOnSuccessListener(r -> {
                if (r.hasResolution() && r.getPendingIntent() != null) {
                    connectCall = call;
                    consent.launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build());
                } else connected(call, r);
            })
            .addOnFailureListener(e -> rejectDrive(call, DriveClient.explain(e)));
    }

    private void consentDone(ActivityResult res) {
        PluginCall call = connectCall;
        connectCall = null;
        if (call == null) return;
        if (res.getResultCode() != Activity.RESULT_OK) {
            call.reject("cancelled", "CANCELLED");
            return;
        }
        try {
            AuthorizationResult r = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(res.getData());
            connected(call, r);
        } catch (Exception e) {
            rejectDrive(call, DriveClient.explain(e));
        }
    }

    private void connected(PluginCall call, AuthorizationResult r) {
        String token = r.getAccessToken();
        if (token == null) {
            call.reject("Google didn't give access to Drive", "CONSENT");
            return;
        }
        io.execute(() -> {
            String email = DriveClient.email(token);
            DriveClient.prefs(getContext()).edit().putBoolean("connected", true).putString("email", email).putString("lastError", "").apply();
            status(call);
        });
    }

    private void rejectDrive(PluginCall call, Exception e) {
        String code = e instanceof DriveClient.NotSetUp ? "NOT_SET_UP" : e instanceof DriveClient.NeedsConsent ? "CONSENT"
            : e instanceof java.io.IOException ? "OFFLINE" : "ERROR";
        call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't reach Google", code);
    }

    private void status(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(DriveClient.status(getContext())));
        } catch (Exception e) {
            call.reject("status");
        }
    }

    @PluginMethod
    public void driveStatus(PluginCall call) { status(call); }

    @PluginMethod
    public void drivePull(PluginCall call) {
        io.execute(() -> {
            try {
                if (!DriveClient.prefs(getContext()).getBoolean("connected", false)) throw new DriveClient.NeedsConsent();
                JSONObject r = DriveClient.pull(getContext());
                DriveClient.prefs(getContext()).edit().putString("lastError", "").apply();
                call.resolve(JSObject.fromJSONObject(r));
            } catch (Exception e) {
                rejectDrive(call, e);
            }
        });
    }

    /** Stage the encrypted file and upload it now, or as soon as there's internet. */
    @PluginMethod
    public void drivePush(PluginCall call) {
        String text = call.getString("text", "");
        io.execute(() -> {
            try {
                if (!DriveClient.prefs(getContext()).getBoolean("connected", false)) throw new DriveClient.NeedsConsent();
                DriveClient.stage(getContext(), text);
                DrivePushWorker.enqueue(getContext());
                status(call);
            } catch (Exception e) {
                rejectDrive(call, e);
            }
        });
    }

    @PluginMethod
    public void driveDisconnect(PluginCall call) {
        DrivePushWorker.cancel(getContext());
        DriveClient.forget(getContext());
        call.resolve();
    }
}
