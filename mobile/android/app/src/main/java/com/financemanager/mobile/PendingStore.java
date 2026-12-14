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

    static final int ADDED = 1, DUPLICATE = 0, FAILED = -1;
    /** Same message again within this time = the app re-posting or updating its notification, not a new payment. */
    static final long SAME_WINDOW = 2 * 60_000L;
    static String lastError = "";

    /**
     * Adds an item unless the very same message was seen in the last 2 minutes.
     * (Two real payments can have identical text, e.g. the same amount to the same person, so
     * older identical messages count as new payments.)
     */
    static int add(Context ctx, JSONObject item, String dedupeKey) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray seen = st.getJSONArray("seen"), items = st.getJSONArray("items");
                String h = hash(dedupeKey);
                long now = item.optLong("time", System.currentTimeMillis());
                for (int i = 0; i < seen.length(); i++) {
                    String e = seen.getString(i);
                    int c = e.lastIndexOf(':');
                    if (c < 0 || !h.equals(e.substring(0, c))) continue;
                    try {
                        if (Math.abs(now - Long.parseLong(e.substring(c + 1))) < SAME_WINDOW) return DUPLICATE;
                    } catch (NumberFormatException ignored) {
                    }
                }
                /* the same payment often arrives twice (bank SMS + bank app): same amount within 10 minutes */
                long amt = item.optLong("amount", -1), at = item.optLong("time", 0);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject o = items.getJSONObject(i);
                    if (amt > 0 && o.optLong("amount", -2) == amt && Math.abs(o.optLong("time", 0) - at) < 10 * 60_000L
                            && !o.optString("src").equals(item.optString("src"))) {
                        item.put("dupOf", o.optString("id"));
                    }
                }
                seen.put(h + ":" + now);
                while (seen.length() > MAX_SEEN) seen.remove(0);
                items.put(item);
                while (items.length() > MAX_ITEMS) items.remove(0);
                write(ctx, st);
                return ADDED;
            } catch (Exception e) {
                lastError = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
                return FAILED;
            }
        }
    }

    /**
     * A message from a watched app (or a bank-looking SMS) that wasn't turned into a suggestion,
     * kept with the reason so the app can show it under "Not added automatically".
     */
    static int addSkipped(Context ctx, JSONObject item, String reason) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray sk = st.getJSONArray("skipped");
                String text = item.optString("text") + "|" + item.optString("title");
                long now = item.optLong("time", 0);
                for (int i = 0; i < sk.length(); i++) {
                    JSONObject o = sk.getJSONObject(i);
                    if ((o.optString("text") + "|" + o.optString("title")).equals(text) && o.optString("origin").equals(item.optString("origin"))
                            && Math.abs(o.optLong("time", 0) - now) < SAME_WINDOW) return DUPLICATE;
                }
                item.put("reason", reason);
                sk.put(item);
                while (sk.length() > MAX_SKIPPED) sk.remove(0);
                write(ctx, st);
                return ADDED;
            } catch (Exception e) {
                lastError = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
                return FAILED;
            }
        }
    }

    /**
     * Shows the app what's waiting WITHOUT removing it. Items stay here until the app confirms
     * (ack) that it has saved them in its own encrypted data, so nothing is lost if the app is
     * locked, closed or crashes in between.
     */
    static JSONObject peekAll(Context ctx) {
        synchronized (LOCK) {
            JSONObject out = new JSONObject();
            try {
                JSONObject st = read(ctx);
                out.put("items", st.getJSONArray("items"));
                out.put("skipped", st.getJSONArray("skipped"));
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

    /** The app has saved these: remove them from the queue. */
    static void ack(Context ctx, java.util.Set<String> ids) {
        if (ids.isEmpty()) return;
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                for (String k : new String[] { "items", "skipped" }) {
                    JSONArray a = st.getJSONArray(k), keep = new JSONArray();
                    for (int i = 0; i < a.length(); i++) if (!ids.contains(a.getJSONObject(i).optString("id"))) keep.put(a.get(i));
                    st.put(k, keep);
                }
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
    }

    /*
     * Reminders: transactions you were alerted about and haven't added or ignored yet.
     * Unlike "items", they stay here after the app has taken the transaction over (ack), until the
     * app reports that you answered it (setWaiting). Kept encrypted with the rest of the queue.
     */
    private static final int MAX_REMIND = 100;

    /** Starts reminding about this transaction; the first reminder is due at {@code next}. */
    static void remindAdd(Context ctx, JSONObject item, long next) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray a = st.getJSONArray("remind");
                String id = item.optString("id");
                for (int i = 0; i < a.length(); i++) if (id.equals(a.getJSONObject(i).getJSONObject("item").optString("id"))) return;
                JSONObject slim = new JSONObject();
                for (String k : new String[] { "id", "amount", "currency", "dir", "merchant", "originName", "time" }) if (item.has(k)) slim.put(k, item.get(k));
                a.put(new JSONObject().put("item", slim).put("n", 0).put("next", next).put("since", System.currentTimeMillis()));
                while (a.length() > MAX_REMIND) a.remove(0);
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
    }

    interface RemindEdit {
        /** Gets the reminder list ({item, n: reminders sent so far, next: when the next is due, since}) and returns the new one. */
        JSONArray apply(JSONArray list) throws JSONException;
    }

    /** Reads, changes and saves the reminder list in one step, so a payment detected meanwhile isn't lost. */
    static JSONArray editReminders(Context ctx, RemindEdit edit) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray before = st.getJSONArray("remind");
                JSONArray after = edit.apply(new JSONArray(before.toString()));
                if (!after.toString().equals(before.toString())) {
                    st.put("remind", after);
                    write(ctx, st);
                }
                return after;
            } catch (Exception e) {
                return new JSONArray();
            }
        }
    }

    /**
     * The app's list of transactions still waiting for you. Reminders for anything not on it, and not
     * still in this queue (detected after the app last looked), are dropped: you've answered them.
     * Returns the ids that were dropped.
     */
    static java.util.Set<String> keepWaiting(Context ctx, java.util.Set<String> waiting) {
        java.util.Set<String> dropped = new java.util.HashSet<>();
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                java.util.Set<String> queued = new java.util.HashSet<>();
                JSONArray items = st.getJSONArray("items");
                for (int i = 0; i < items.length(); i++) queued.add(items.getJSONObject(i).optString("id"));
                JSONArray a = st.getJSONArray("remind"), keep = new JSONArray();
                for (int i = 0; i < a.length(); i++) {
                    JSONObject e = a.getJSONObject(i);
                    String id = e.getJSONObject("item").optString("id");
                    if (waiting.contains(id) || queued.contains(id)) keep.put(e);
                    else dropped.add(id);
                }
                if (dropped.isEmpty()) return dropped;
                st.put("remind", keep);
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
        return dropped;
    }

    /** Detection log and "last read", kept encrypted with the queue (no amounts or message text). */
    static void log(Context ctx, String from, String what) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                JSONArray a = st.getJSONArray("log");
                a.put(new JSONObject().put("t", System.currentTimeMillis()).put("from", from).put("what", what));
                while (a.length() > 30) a.remove(0);
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
    }

    static void markRead(Context ctx, String app) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                st.put("last", new JSONObject().put("at", System.currentTimeMillis()).put("app", app));
                write(ctx, st);
            } catch (Exception ignored) {
            }
        }
    }

    static JSONObject meta(Context ctx) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                return new JSONObject().put("log", st.getJSONArray("log")).put("last", st.optJSONObject("last") == null ? new JSONObject() : st.getJSONObject("last"));
            } catch (Exception e) {
                return new JSONObject();
            }
        }
    }

    static void clearLog(Context ctx) {
        synchronized (LOCK) {
            try {
                JSONObject st = read(ctx);
                st.put("log", new JSONArray());
                write(ctx, st);
            } catch (Exception ignored) {
            }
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
        JSONObject empty = new JSONObject().put("items", new JSONArray()).put("seen", new JSONArray()).put("skipped", new JSONArray()).put("log", new JSONArray())
            .put("remind", new JSONArray());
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
            if (!o.has("log")) o.put("log", new JSONArray());
            if (!o.has("remind")) o.put("remind", new JSONArray());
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
