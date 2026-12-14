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
 * 1. Reminders. A transaction you were alerted about but haven't added or ignored is alerted again
 *    after 1 hour, 3 hours, then every 6 hours, for up to 3 days. Nothing between 10 PM and 8 AM:
 *    those wait until 8 AM. Several due at once give one alert ("3 transactions not added yet").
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
    /** Gaps before the 1st, 2nd and 3rd reminder; after that the last gap repeats. */
    static final long[] GAPS = { 60 * 60_000L, 3 * 60 * 60_000L, 6 * 60 * 60_000L };
    static final long GIVE_UP = 3 * 24 * 60 * 60_000L;
    static final long WATCHDOG = 15 * 60_000L;
    static final int QUIET_FROM = 22, QUIET_TO = 8;

    private Reminders() {}

    /** A new transaction was alerted: remind about it until it's answered. */
    static void track(Context ctx, JSONObject item) {
        PendingStore.remindAdd(ctx, item, nextTime(System.currentTimeMillis(), 0));
        schedule(ctx);
    }

    /** The app's current list of transactions still waiting for you: everything else is answered. */
    static void keepWaiting(Context ctx, Set<String> waiting) {
        for (String id : PendingStore.keepWaiting(ctx, waiting)) Notifier.cancel(ctx, id);
        if (PendingStore.editReminders(ctx, l -> l).length() == 0) Notifier.cancelSummary(ctx);
        schedule(ctx);
    }

    /** When the reminder after {@code sent} reminders is due, counting from {@code from}, moved out of quiet hours. */
    static long nextTime(long from, int sent) {
        long t = from + GAPS[Math.min(sent, GAPS.length - 1)];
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
        PendingStore.editReminders(ctx, list -> {
            JSONArray keep = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                if (now - e.optLong("since", now) > GIVE_UP) continue;
                if (e.optLong("next", 0) <= now) {
                    int n = e.optInt("n", 0) + 1;
                    e.put("n", n).put("next", nextTime(now, n));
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
