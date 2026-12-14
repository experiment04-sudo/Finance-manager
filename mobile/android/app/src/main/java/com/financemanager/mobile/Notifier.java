package com.financemanager.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONObject;

/** Posts "Payment detected — tap to add it". Tapping opens the app's Add Expense with the amount filled in. */
final class Notifier {
    static final String CHANNEL = "payments";
    static final String EXTRA_ID = "fm_pending_id";

    private Notifier() {}

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Detected payments", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Asks you to enter a payment the app spotted in a bank SMS or app notification");
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    static boolean show(Context ctx, JSONObject item) {
        return post(ctx, item, 0);
    }

    /** "Still not added": the same alert again, for a transaction you haven't added or ignored yet. */
    static boolean remind(Context ctx, JSONObject item, int nth) {
        return post(ctx, item, Math.max(1, nth));
    }

    /** One alert for several transactions still waiting. Tapping it opens the Inbox. */
    static boolean remindMany(Context ctx, int count) {
        String title = count + " transactions not added yet";
        String body = "You haven't added or ignored them. Tap to review them in Inbox";
        Notification pub = publicVersion(ctx);
        Notification n = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_pay)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(pub)
            .setAutoCancel(true)
            .setContentIntent(open(ctx, INBOX))
            .build();
        return notify(ctx, SUMMARY_ID, n);
    }

    /**
     * "Possible transaction": a message from a bank or wallet that looks like money moved but couldn't be read
     * fully (no clear amount, or not clear which way). Tapping opens Inbox, where it's under "Not added automatically".
     */
    static boolean maybe(Context ctx, JSONObject item) {
        try {
            ensureChannel(ctx);
            String app = item.optString("originName", "SMS");
            long amt = item.optLong("amount", -1);
            String cur = item.optString("currency", "");
            String title = "Possible transaction in " + app;
            if (amt > 0) title += ": " + (cur.isEmpty() ? "" : cur.toUpperCase(java.util.Locale.ROOT).replace("RS", "Rs") + " ") + PayParser.formatAmount(amt);
            String body = "Our system detected a transaction but couldn't read all of it. Tap to check it and add it";
            NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_pay)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion(ctx))
                .setAutoCancel(true)
                .setContentIntent(open(ctx, INBOX));
            long when = item.optLong("time", 0);
            if (when > 0) b.setWhen(when).setShowWhen(true);
            return notify(ctx, item.optString("id").hashCode(), b.build());
        } catch (Exception e) {
            return false;
        }
    }

    /** Takes the alert for this transaction off the screen (you've answered it in the app). */
    static void cancel(Context ctx, String id) {
        try {
            NotificationManagerCompat.from(ctx).cancel(id.hashCode());
        } catch (Exception ignored) {
        }
    }

    static void cancelSummary(Context ctx) {
        try {
            NotificationManagerCompat.from(ctx).cancel(SUMMARY_ID);
        } catch (Exception ignored) {
        }
    }

    /** Opens the app's Inbox instead of one transaction. */
    static final String INBOX = "inbox";
    private static final int SUMMARY_ID = 0x46_4d_52; /* "FMR" */

    private static boolean post(Context ctx, JSONObject item, int reminder) {
        try {
            ensureChannel(ctx);
            String id = item.optString("id");
            long amt = item.optLong("amount", -1);
            String cur = item.optString("currency", "");
            String merchant = item.optString("merchant", "");
            boolean credit = "credit".equals(item.optString("dir"));
            boolean debit = "debit".equals(item.optString("dir"));
            String app = item.optString("originName", "SMS");
            String title, body;
            if (amt > 0) {
                String money = (cur.isEmpty() ? "" : cur.toUpperCase(java.util.Locale.ROOT).replace("RS", "Rs") + " ") + PayParser.formatAmount(amt);
                title = (credit ? "Money received: " : debit ? "Payment detected: " : "Transaction detected: ") + money;
                body = (merchant.isEmpty() ? "" : (credit ? "From " : debit ? "At " : "") + merchant + " · ") + "from " + app + " · Tap to add it";
            } else {
                /* a payment, but the message didn't show the amount */
                title = (credit ? "Money received" : debit ? "Payment detected" : "Transaction detected") + " in " + app;
                body = (merchant.isEmpty() ? "" : (credit ? "From " : debit ? "To " : "") + merchant + " · ") + "Amount not shown. Tap to enter it";
            }
            if (reminder > 0) {
                title = "Not added yet · " + title;
                body = "You haven't added or ignored this. " + body;
            }

            NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_pay)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion(ctx))
                .setAutoCancel(true)
                .setContentIntent(open(ctx, id));
            /* show when the payment happened, not when this alert was posted */
            long when = item.optLong("time", 0);
            if (when > 0) b.setWhen(when).setShowWhen(true);
            return notify(ctx, id.hashCode(), b.build());
        } catch (Exception e) {
            /* notifications not allowed: the payment still waits in the app's Notifications tab */
            return false;
        }
    }

    /** On the lock screen only "Payment detected" shows: no amounts or names. */
    private static Notification publicVersion(Context ctx) {
        return new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_pay)
            .setContentTitle("Payment detected")
            .setContentText("Unlock to see and add it")
            .build();
    }

    private static PendingIntent open(Context ctx, String id) {
        Intent open = new Intent(ctx, MainActivity.class)
            .setAction("com.financemanager.mobile.REVIEW")
            .putExtra(EXTRA_ID, id)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean notify(Context ctx, int nid, Notification n) {
        try {
            ensureChannel(ctx);
            NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
            if (!nm.areNotificationsEnabled()) return false;
            nm.notify(nid, n);
            return true;
        } catch (SecurityException e) {
            return false;
        }
    }
}
