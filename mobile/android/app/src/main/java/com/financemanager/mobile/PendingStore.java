package com.financemanager.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Detected payments waiting for you to review, kept in the app's private storage and
 * encrypted with a key that never leaves the phone's secure hardware (Android Keystore).
 * The app moves them into its own encrypted data as soon as you unlock it.
 */
final class PendingStore {
    private static final String KEY_ALIAS = "fm_queue_v1";
    private static final String FILE = "pending.bin";
    private static final int MAX_ITEMS = 300, MAX_SEEN = 800, MAX_SKIPPED = 40;
    private static final Object LOCK = new Object();

    private PendingStore() {}

    /** Adds an item unless the same message was already seen. Returns false for a duplicate. */
    static boolean add(Context ctx, JSONObject item, String dedupeKey) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray seen = st.getJSONArray("seen"), items = st.getJSONArray("items");
                String h = hash(dedupeKey);
                for (int i = 0; i < seen.length(); i++) if (h.equals(seen.getString(i))) return false;
                /* the same payment often arrives twice (bank SMS + bank app): same amount within 10 minutes */
                long amt = item.optLong("amount", -1), at = item.optLong("time", 0);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject o = items.getJSONObject(i);
                    if (amt > 0 && o.optLong("amount", -2) == amt && Math.abs(o.optLong("time", 0) - at) < 10 * 60_000L
                            && !o.optString("src").equals(item.optString("src"))) {
                        item.put("dupOf", o.optString("id"));
                    }
                }
                seen.put(h);
                while (seen.length() > MAX_SEEN) seen.remove(0);
                items.put(item);
                while (items.length() > MAX_ITEMS) items.remove(0);
                write(ctx, st);
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }

    /**
     * A message from a watched app (or a bank-looking SMS) that wasn't turned into a suggestion,
     * kept with the reason so the app can show it under "Not added automatically".
     */
    static void addSkipped(Context ctx, JSONObject item, String reason) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray sk = st.getJSONArray("skipped");
                String text = item.optString("text") + "|" + item.optString("title");
                for (int i = 0; i < sk.length(); i++) {
                    JSONObject o = sk.getJSONObject(i);
                    if ((o.optString("text") + "|" + o.optString("title")).equals(text) && o.optString("origin").equals(item.optString("origin"))) return;
                }
                item.put("reason", reason);
                sk.put(item);
                while (sk.length() > MAX_SKIPPED) sk.remove(0);
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
    }

    /** Hands over every waiting item (and skipped message) and empties the queue: the app now holds them, encrypted. */
    static JSONObject takeAll(Context ctx) {
        synchronized (LOCK) {
            JSONObject out = new JSONObject();
            try {
                JSONObject st = read(ctx);
                out.put("items", st.getJSONArray("items"));
                out.put("skipped", st.getJSONArray("skipped"));
                st.put("items", new JSONArray());
                st.put("skipped", new JSONArray());
                write(ctx, st);
            } catch (Exception e) {
                try {
                    out.put("items", new JSONArray());
                    out.put("skipped", new JSONArray());
                } catch (Exception ignored) {
                }
            }
            return out;
        }
    }

    static int count(Context ctx) {
        synchronized (LOCK) {
            try {
                return read(ctx).getJSONArray("items").length();
            } catch (Exception e) {
                return 0;
            }
        }
    }

    static void wipe(Context ctx) {
        synchronized (LOCK) {
            new File(ctx.getFilesDir(), FILE).delete();
        }
    }

    private static JSONObject read(Context ctx) throws Exception {
        File f = new File(ctx.getFilesDir(), FILE);
        JSONObject empty = new JSONObject().put("items", new JSONArray()).put("seen", new JSONArray()).put("skipped", new JSONArray());
        if (!f.exists()) return empty;
        byte[] all = readAll(f);
        if (all.length < 13) return empty;
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, 12));
            byte[] plain = c.doFinal(all, 12, all.length - 12);
            JSONObject o = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            if (!o.has("items")) o.put("items", new JSONArray());
            if (!o.has("seen")) o.put("seen", new JSONArray());
            if (!o.has("skipped")) o.put("skipped", new JSONArray());
            return o;
        } catch (Exception e) {
            /* damaged or tampered file: the encryption check fails, so start clean rather than trust it */
            return empty;
        }
    }

    private static void write(Context ctx, JSONObject st) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(st.toString().getBytes(StandardCharsets.UTF_8));
        File tmp = new File(ctx.getFilesDir(), FILE + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(iv);
            out.write(ct);
            out.getFD().sync();
        }
        /* write-then-rename, so a crash mid-write never leaves a half-written file */
        if (!tmp.renameTo(new File(ctx.getFilesDir(), FILE))) throw new java.io.IOException("rename");
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return kg.generateKey();
    }

    private static byte[] readAll(File f) throws java.io.IOException {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    static String hash(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(String.valueOf(s).getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(d, 0, 16, Base64.NO_WRAP);
        } catch (Exception e) {
            return String.valueOf(String.valueOf(s).hashCode());
        }
    }

    static JSONObject item(String src, String origin, String originName, String title, String text, long time, PayParser.Result p)
            throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", Long.toString(time, 36) + Integer.toString((int) (Math.random() * 1e6), 36));
        o.put("src", src);
        o.put("origin", origin);
        o.put("originName", originName);
        o.put("title", title == null ? "" : title);
        o.put("text", text == null ? "" : text);
        o.put("time", time);
        o.put("amount", p.amount);
        o.put("currency", p.currency);
        o.put("dir", p.dir);
        o.put("merchant", p.merchant);
        return o;
    }
}
