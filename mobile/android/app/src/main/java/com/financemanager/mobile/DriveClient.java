package com.financemanager.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.TimeUnit;

/**
 * Google Drive, using only the "files this app created" permission (drive.file): the app can't see anything
 * else in your Drive. What it uploads is already encrypted with your backup password before it gets here.
 *
 * One file, "Finance Manager sync.fmb". Uploads only go ahead when the file on Drive is the version this phone
 * last saw; if another device changed it in between, the upload waits until the app is opened and the two are
 * merged (see app.js driveSync), so nothing from the other device is overwritten.
 */
final class DriveClient {
    static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
    static final String NAME = "Finance Manager sync.fmb";
    private static final String API = "https://www.googleapis.com/drive/v3/files";
    private static final String UP = "https://www.googleapis.com/upload/drive/v3/files";
    private static final String P = "fm_drive";

    /** Needs the user to approve access in Google's screen (first time, or after access was removed). */
    static final class NeedsConsent extends Exception { NeedsConsent() { super("Reconnect Google Drive"); } }
    /** The Google Cloud project for this app isn't set up (or this phone's app isn't registered in it). */
    static final class NotSetUp extends Exception { NotSetUp(String m) { super(m); } }
    static final class Http extends Exception { final int code; Http(int code, String m) { super(m); this.code = code; } }

    private DriveClient() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(P, Context.MODE_PRIVATE); }

    static AuthorizationRequest request() {
        return AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).build();
    }

    /** A fresh access token without showing anything; fails with NeedsConsent if Google needs to ask first. */
    static String token(Context ctx) throws Exception {
        AuthorizationResult r;
        try {
            r = Tasks.await(Identity.getAuthorizationClient(ctx).authorize(request()), 40, TimeUnit.SECONDS);
        } catch (java.util.concurrent.ExecutionException e) {
            throw explain(e.getCause() != null ? e.getCause() : e);
        }
        if (r.hasResolution() || r.getAccessToken() == null) throw new NeedsConsent();
        return r.getAccessToken();
    }

    /** Google's errors for an unregistered app are cryptic: turn the common ones into something usable. */
    static Exception explain(Throwable t) {
        String m = String.valueOf(t.getMessage());
        if (t instanceof com.google.android.gms.common.api.ApiException) {
            int code = ((com.google.android.gms.common.api.ApiException) t).getStatusCode();
            /* 10 = DEVELOPER_ERROR: package name / SHA-1 not registered in a Google Cloud project */
            if (code == 10) return new NotSetUp("Google doesn't know this app yet. Do the Google setup steps (package name and SHA-1).");
            if (code == 7) return new java.io.IOException("No internet connection");
            if (code == 16) return new NeedsConsent();
        }
        return t instanceof Exception ? (Exception) t : new Exception(m);
    }

    static final class Resp { int code; byte[] body; String text() { return new String(body, StandardCharsets.UTF_8); } }

    static Resp http(String method, String url, String token, byte[] body, String type) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(40000);
        c.setInstanceFollowRedirects(true);
        if ("PATCH".equals(method)) {
            /* HttpURLConnection has no PATCH: Google accepts the override header */
            c.setRequestMethod("POST");
            c.setRequestProperty("X-HTTP-Method-Override", "PATCH");
        } else c.setRequestMethod(method);
        c.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", type);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream o = c.getOutputStream()) { o.write(body); }
        }
        Resp r = new Resp();
        r.code = c.getResponseCode();
        InputStream in = r.code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in != null) try (InputStream i = in) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = i.read(buf)) > 0) {
                b.write(buf, 0, n);
                if (b.size() > 40 * 1024 * 1024) throw new java.io.IOException("file too big");
            }
        }
        r.body = b.toByteArray();
        c.disconnect();
        return r;
    }

    private static Resp ok(Resp r) throws Exception {
        if (r.code == 401) throw new NeedsConsent();
        if (r.code == 403 && r.text().contains("accessNotConfigured"))
            throw new NotSetUp("The Google Drive API is off in your Google Cloud project. Do step 2 of the Google setup.");
        if (r.code >= 400) throw new Http(r.code, "Google Drive error " + r.code);
        return r;
    }

    static String email(String token) {
        try {
            Resp r = ok(http("GET", "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", token, null, null));
            return new JSONObject(r.text()).getJSONObject("user").optString("emailAddress", "");
        } catch (Exception e) {
            return "";
        }
    }

    /** {id, version} of our file, or null. Uses the saved id, else searches (finds a file made by your other device). */
    static JSONObject locate(Context ctx, String token) throws Exception {
        String id = prefs(ctx).getString("fileId", "");
        if (!id.isEmpty()) {
            Resp r = http("GET", API + "/" + id + "?fields=id,version,trashed", token, null, null);
            if (r.code == 200) {
                JSONObject o = new JSONObject(r.text());
                if (!o.optBoolean("trashed")) return o;
            } else if (r.code != 404) ok(r);
        }
        String q = "name = '" + NAME + "' and trashed = false and appProperties has { key='fm' and value='sync1' }";
        Resp r = ok(http("GET", API + "?spaces=drive&orderBy=modifiedTime%20desc&pageSize=5&fields=files(id,version)&q=" + URLEncoder.encode(q, "UTF-8"), token, null, null));
        JSONArray f = new JSONObject(r.text()).optJSONArray("files");
        if (f == null || f.length() == 0) {
            prefs(ctx).edit().remove("fileId").apply();
            return null;
        }
        JSONObject o = f.getJSONObject(0);
        prefs(ctx).edit().putString("fileId", o.getString("id")).apply();
        return o;
    }

    /** Download the file. Afterwards this phone "knows" that version, so its next upload may replace it. */
    static JSONObject pull(Context ctx) throws Exception {
        String t = token(ctx);
        JSONObject out = new JSONObject();
        JSONObject f = locate(ctx, t);
        if (f == null) {
            prefs(ctx).edit().putString("known", "").putBoolean("needsMerge", false).putLong("lastPullAt", System.currentTimeMillis()).apply();
            out.put("exists", false);
            return out;
        }
        Resp r = ok(http("GET", API + "/" + f.getString("id") + "?alt=media", t, null, null));
        prefs(ctx).edit().putString("known", f.optString("version")).putBoolean("needsMerge", false).putLong("lastPullAt", System.currentTimeMillis()).apply();
        out.put("exists", true);
        out.put("text", r.text());
        out.put("version", f.optString("version"));
        return out;
    }

    static File outFile(Context ctx) { return new File(ctx.getFilesDir(), "drive-out.fmb"); }

    /** Keep the latest encrypted file for the background upload. */
    static void stage(Context ctx, String text) throws Exception {
        File f = outFile(ctx), tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(text.getBytes(StandardCharsets.UTF_8));
            o.getFD().sync();
        }
        if (!tmp.renameTo(f)) throw new java.io.IOException("couldn't stage upload");
        prefs(ctx).edit().putBoolean("pending", true).apply();
    }

    /** The upload itself (runs in the background worker). Returns false if it must wait for a merge. */
    static boolean push(Context ctx) throws Exception {
        File f = outFile(ctx);
        if (!f.exists()) {
            prefs(ctx).edit().putBoolean("pending", false).apply();
            return true;
        }
        long m0 = f.lastModified(), l0 = f.length();
        byte[] data;
        try (InputStream in = new java.io.FileInputStream(f)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            data = b.toByteArray();
        }
        String t = token(ctx);
        SharedPreferences p = prefs(ctx);
        String known = p.getString("known", "");
        JSONObject cur = locate(ctx, t);
        String version;
        if (cur == null) {
            /* first upload (or the file was deleted from Drive): create it */
            String boundary = "fm" + Long.toHexString(System.nanoTime());
            JSONObject meta = new JSONObject().put("name", NAME).put("mimeType", "application/octet-stream")
                .put("description", "Encrypted Finance Manager data. Open it with the Finance app and your backup password.")
                .put("appProperties", new JSONObject().put("fm", "sync1"));
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            b.write(("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + meta + "\r\n--" + boundary
                + "\r\nContent-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            b.write(data);
            b.write(("\r\n--" + boundary + "--").getBytes(StandardCharsets.UTF_8));
            Resp r = ok(http("POST", UP + "?uploadType=multipart&fields=id,version", t, b.toByteArray(), "multipart/related; boundary=" + boundary));
            JSONObject o = new JSONObject(r.text());
            p.edit().putString("fileId", o.getString("id")).apply();
            version = o.optString("version");
        } else {
            if (!cur.optString("version").equals(known)) {
                /* your other device uploaded since this phone last looked: merge first (next time the app opens) */
                p.edit().putBoolean("needsMerge", true).apply();
                return false;
            }
            Resp r = ok(http("PATCH", UP + "/" + cur.getString("id") + "?uploadType=media&fields=id,version", t, data, "application/octet-stream"));
            version = new JSONObject(r.text()).optString("version");
        }
        /* only clear "pending" if nothing newer was staged while uploading */
        File now = outFile(ctx);
        boolean newer = now.exists() && (now.lastModified() != m0 || now.length() != l0);
        p.edit().putString("known", version).putBoolean("needsMerge", false).putBoolean("pending", newer)
            .putLong("lastPushAt", System.currentTimeMillis()).putString("lastError", "").apply();
        if (!newer) //noinspection ResultOfMethodCallIgnored
            outFile(ctx).delete();
        return true;
    }

    static JSONObject status(Context ctx) throws Exception {
        SharedPreferences p = prefs(ctx);
        JSONObject s = new JSONObject();
        s.put("connected", p.getBoolean("connected", false));
        s.put("email", p.getString("email", ""));
        s.put("pending", p.getBoolean("pending", false));
        s.put("needsMerge", p.getBoolean("needsMerge", false));
        s.put("lastPushAt", p.getLong("lastPushAt", 0));
        s.put("lastPullAt", p.getLong("lastPullAt", 0));
        s.put("error", p.getString("lastError", ""));
        return s;
    }

    static void forget(Context ctx) {
        prefs(ctx).edit().clear().apply();
        //noinspection ResultOfMethodCallIgnored
        outFile(ctx).delete();
    }
}
