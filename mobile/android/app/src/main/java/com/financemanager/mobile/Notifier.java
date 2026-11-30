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

            Intent open = new Intent(ctx, MainActivity.class)
                .setAction("com.financemanager.mobile.REVIEW")
                .putExtra(EXTRA_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(ctx, id.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            /* on the lock screen only "Payment detected" shows: no amounts or names */
            Notification pub = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_pay)
                .setContentTitle("Payment detected")
                .setContentText("Unlock to see and add it")
                .build();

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
                .setContentIntent(pi)
                .build();
            NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
            if (!nm.areNotificationsEnabled()) return false;
            nm.notify(id.hashCode(), n);
            return true;
        } catch (SecurityException e) {
            /* notifications not allowed: the payment still waits in the app's Notifications tab */
            return false;
        }
    }
}
