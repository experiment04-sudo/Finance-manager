package com.financemanager.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Set;

/**
 * Two jobs on one alarm, so detection keeps up and nothing waits unnoticed:
 *
 * 1. Reminders. A transaction you were alerted about but haven't added or ignored is alerted again,
 *    by default after 1 hour and then every 6 hours, for up to 3 days, and not between 10 PM and 8 AM
 *    (those wait until 8 AM). You can change all of this in Settings → Payment detection → Reminders.
 *    Several due at once give one alert ("3 transactions not added yet").
 *    Adding or ignoring it in the app stops its reminders and clears its alert.
 *
 * 2. Keeping the notification reader connected. Battery savers (Realme, OPPO, Xiaomi, Vivo, Samsung)
 *    disconnect it in the background, and Android may take hours to reconnect it on its own, which is
 *    what made payment alerts arrive hours late. Every 15 minutes this asks Android to reconnect it.
 *
 * Alarms are inexact and may be held a few minutes while the phone sleeps (Doze); that keeps the
 * battery cost close to nothing.
 */
final class Reminders {
    static final String ACTION = "com.financemanager.mobile.REMIND";
    static final long WATCHDOG = 15 * 60_000L;
    static final int QUIET_FROM = 22, QUIET_TO = 8;

    private Reminders() {}

    /** A new transaction was alerted: remind about it until it's answered. */
    static void track(Context ctx, JSONObject item) {
        if (!WatchPrefs.remindOn(ctx)) return;
        PendingStore.remindAdd(ctx, item, nextTime(ctx, System.currentTimeMillis(), 0));
        schedule(ctx);
    }

    /** The app's current list of transactions still waiting for you: everything else is answered. */
    static void keepWaiting(Context ctx, Set<String> waiting) {
        for (String id : PendingStore.keepWaiting(ctx, waiting)) Notifier.cancel(ctx, id);
        if (PendingStore.editReminders(ctx, l -> l).length() == 0) Notifier.cancelSummary(ctx);
        schedule(ctx);
    }

    static long nextTime(Context ctx, long from, int sent) {
        return nextTime(from, sent, WatchPrefs.remindFirst(ctx) * 60_000L, WatchPrefs.remindEvery(ctx) * 3_600_000L, WatchPrefs.quiet(ctx));
    }

    /**
     * When the reminder after {@code sent} reminders is due, counting from {@code from}: {@code first} after the
     * alert, then every {@code every}; moved to 8 AM if it falls in quiet hours.
     */
    static long nextTime(long from, int sent, long first, long every, boolean quiet) {
        long t = from + (sent == 0 ? first : every);
        if (!quiet) return t;
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(t);
        int h = c.get(Calendar.HOUR_OF_DAY);
        if (h >= QUIET_FROM || h < QUIET_TO) {
            if (h >= QUIET_FROM) c.add(Calendar.DAY_OF_YEAR, 1);
            c.set(Calendar.HOUR_OF_DAY, QUIET_TO);
            c.set(Calendar.MINUTE, 0);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            t = c.getTimeInMillis();
        }
        return t;
    }

    /** The alarm went off (or the phone restarted): reconnect the reader, send due reminders, set the next alarm. */
    static void run(Context ctx) {
        rebind(ctx);
        final long now = System.currentTimeMillis();
        final JSONArray due = new JSONArray();
        final boolean on = WatchPrefs.remindOn(ctx);
        final long giveUp = WatchPrefs.remindDays(ctx) * 86_400_000L;
        PendingStore.editReminders(ctx, list -> {
            JSONArray keep = new JSONArray();
            if (!on) return keep; /* reminders turned off: forget the waiting ones */
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                if (now - e.optLong("since", now) > giveUp) continue;
                if (e.optLong("next", 0) <= now) {
                    int n = e.optInt("n", 0) + 1;
                    e.put("n", n).put("last", now).put("next", nextTime(ctx, now, n));
                    due.put(e);
                }
                keep.put(e);
            }
            return keep;
        });
        try {
            if (due.length() == 1) {
                JSONObject e = due.getJSONObject(0);
                Notifier.remind(ctx, e.getJSONObject("item"), e.optInt("n", 1));
            } else if (due.length() > 1) {
                Notifier.remindMany(ctx, waitingCount(ctx));
            }
            if (due.length() > 0) PendingStore.log(ctx, "Reminder", due.length() == 1 ? "Reminded you about 1 transaction not added yet"
                : "Reminded you about " + due.length() + " transactions not added yet");
        } catch (Exception ignored) {
        }
        schedule(ctx);
    }

    /** Settings changed: re-time the waiting reminders from when they were last alerted, or drop them if turned off. */
    static void settingsChanged(Context ctx) {
        final boolean on = WatchPrefs.remindOn(ctx);
        PendingStore.editReminders(ctx, list -> {
            JSONArray keep = new JSONArray();
            if (!on) return keep;
            long now = System.currentTimeMillis();
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                int n = e.optInt("n", 0);
                long from = n == 0 ? e.optLong("since", now) : e.optLong("last", now);
                e.put("next", nextTime(ctx, from, n));
                keep.put(e);
            }
            return keep;
        });
        schedule(ctx);
    }

    /** A sample reminder now, so you can see what it looks like and that alerts get through. */
    static boolean test(Context ctx) {
        try {
            JSONObject item = new JSONObject().put("id", "test-reminder").put("amount", 150000).put("currency", "Rs")
                .put("dir", "debit").put("merchant", "Test shop").put("originName", "Finance").put("time", System.currentTimeMillis());
            return Notifier.remind(ctx, item, 1);
        } catch (Exception e) {
            return false;
        }
    }

    private static int waitingCount(Context ctx) {
        return PendingStore.editReminders(ctx, l -> l).length();
    }

    /** Sets the one alarm for the earliest due reminder, or the reader check, whichever comes first. */
    static void schedule(Context ctx) {
        try {
            long next = Long.MAX_VALUE;
            JSONArray list = PendingStore.editReminders(ctx, l -> l);
            for (int i = 0; i < list.length(); i++) next = Math.min(next, list.getJSONObject(i).optLong("next", Long.MAX_VALUE));
            if (listenerEnabled(ctx)) next = Math.min(next, System.currentTimeMillis() + WATCHDOG);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, new Intent(ctx, ReminderReceiver.class).setAction(ACTION),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            if (next == Long.MAX_VALUE) {
                am.cancel(pi);
                return;
            }
            next = Math.max(next, System.currentTimeMillis() + 60_000L);
            /* inexact, but allowed to fire while the phone sleeps (Doze) */
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi);
        } catch (Exception ignored) {
        }
    }

    /** Asks Android to reconnect the notification reader if a battery saver disconnected it. Harmless when it's connected. */
    static void rebind(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= 24 && listenerEnabled(ctx))
                NotificationListenerService.requestRebind(new ComponentName(ctx, PayListenerService.class));
        } catch (Exception ignored) {
        }
    }

    static boolean listenerEnabled(Context ctx) {
        String flat = Settings.Secure.getString(ctx.getContentResolver(), "enabled_notification_listeners");
        if (flat == null) return false;
        ComponentName me = new ComponentName(ctx, PayListenerService.class);
        for (String s : flat.split(":")) {
            ComponentName c = ComponentName.unflattenFromString(s);
            if (me.equals(c)) return true;
        }
        return false;
    }
}
