package com.financemanager.mobile;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONObject;

import java.util.Set;

/**
 * Reads notifications from the apps you picked (your bank apps, wallets…) and nothing else.
 * Android lets an app see notifications as they arrive and those still in the shade;
 * the system's Notification History is not open to other apps.
 */
public class PayListenerService extends NotificationListenerService {

    /** Catch-up alerts only for notifications this recent: older ones are added quietly. */
    static final long CATCH_UP_ALERT = 12 * 60 * 60_000L;

    @Override
    public void onListenerConnected() {
        /* catch up on what's still in the notification shade. If the reader was disconnected (a battery saver),
           payments that came in meanwhile are found here, so alert about them now instead of adding them silently. */
        try {
            long now = System.currentTimeMillis();
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) for (StatusBarNotification sbn : active) handle(sbn, false, now - sbn.getPostTime() < CATCH_UP_ALERT);
        } catch (Exception ignored) {
        }
        Reminders.schedule(this);
    }

    /** A battery saver or Android disconnected the reader: ask to be connected again straight away. */
    @Override
    public void onListenerDisconnected() {
        PendingStore.log(this, "Detection", "Disconnected by the phone, reconnecting");
        Reminders.rebind(this);
        Reminders.schedule(this);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        handle(sbn, true);
    }

    private void handle(StatusBarNotification sbn, boolean live) {
        handle(sbn, live, live);
    }

    private void handle(StatusBarNotification sbn, boolean live, boolean notify) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) return;
            Set<String> apps = WatchPrefs.apps(this);
            if (!apps.contains(pkg)) return;
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

            Bundle ex = n.extras;
            String title = str(ex.getCharSequence(Notification.EXTRA_TITLE));
            String text = collect(n, title);
            String all = (title + "\n" + text).trim();
            if (all.isEmpty()) return;
            /* some wallet apps draw their own notification layout and put the amount only there: read that too */
            if (PayParser.parse(all).amount <= 0) {
                String drawn = drawnText(n, all);
                if (!drawn.isEmpty()) { text = (text + "\n" + drawn).trim(); all = (title + "\n" + text).trim(); }
            }
            String name = appName(pkg);
            PendingStore.markRead(this, name);
            PayParser.Result r = PayParser.parse(all);
            long time = sbn.getPostTime();
            JSONObject item = PendingStore.item("app", pkg, name, title, text, time, r);
            if (!WatchPrefs.wanted(this, r)) {
                String why = WatchPrefs.reason(this, r);
                int res = PendingStore.addSkipped(this, item, why);
                /* couldn't read it fully, but it looks like money moved: tell you anyway */
                boolean maybe = res == PendingStore.ADDED && notify && WatchPrefs.maybe(this, r, all, true) && Notifier.maybe(this, item);
                PendingStore.log(this, name, res == PendingStore.FAILED ? "Error saving it: " + PendingStore.lastError
                    : res == PendingStore.DUPLICATE ? "Same message again within 2 min"
                    : "Not added automatically: " + why + (maybe ? " · possible transaction alert shown" : ""));
                return;
            }
            /* the same notification re-posted or updated within 2 minutes: only once */
            int res = PendingStore.add(this, item, "app|" + pkg + "|" + all);
            boolean shown = res == PendingStore.ADDED && notify && Notifier.show(this, item);
            if (res == PendingStore.ADDED && notify) Reminders.track(this, item);
            PendingStore.log(this, name, !live && res == PendingStore.ADDED
                ? (shown ? "Found after reconnecting · alert shown" : "Added to Notifications (was already in the shade)")
                : WatchPrefs.outcome(res, shown, this));
        } catch (Exception e) {
            PendingStore.log(this, sbn.getPackageName(), "Error: " + e.getClass().getSimpleName());
        }
    }

    /** All the text a notification carries: title, short and expanded text, sub-text, summary, lines, chat messages. */
    static String collect(Notification n, String title) {
        Bundle ex = n.extras;
        java.util.List<String> parts = new java.util.ArrayList<>();
        String[] keys = { Notification.EXTRA_BIG_TEXT, Notification.EXTRA_TEXT, Notification.EXTRA_TITLE_BIG, Notification.EXTRA_SUB_TEXT,
            Notification.EXTRA_SUMMARY_TEXT, Notification.EXTRA_INFO_TEXT };
        for (String k : keys) add(parts, str(ex.getCharSequence(k)), title);
        CharSequence[] lines = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) for (CharSequence l : lines) add(parts, str(l), title);
        android.os.Parcelable[] msgs = ex.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (msgs != null) for (android.os.Parcelable m : msgs) if (m instanceof Bundle) add(parts, str(((Bundle) m).getCharSequence("text")), title);
        if (parts.isEmpty() && n.tickerText != null) add(parts, str(n.tickerText), title);
        return android.text.TextUtils.join("\n", parts);
    }

    private static void add(java.util.List<String> parts, String s, String title) {
        if (s.isEmpty() || s.equals(title)) return;
        for (int i = 0; i < parts.size(); i++) {
            String p = parts.get(i);
            if (p.contains(s)) return;
            if (s.contains(p)) { parts.set(i, s); return; }
        }
        parts.add(s);
    }

    /** Text shown in an app's own notification layout (custom RemoteViews), which isn't in the fields above. */
    @SuppressWarnings("deprecation")
    private String drawnText(Notification n, String already) {
        StringBuilder out = new StringBuilder();
        for (android.widget.RemoteViews rv : new android.widget.RemoteViews[] { n.bigContentView, n.contentView }) {
            if (rv == null) continue;
            try {
                android.view.View v = rv.apply(this, new android.widget.FrameLayout(this));
                texts(v, out, already);
            } catch (Throwable ignored) {
                /* some layouts can't be drawn outside their app: skip them */
            }
            if (out.length() > 0) break;
        }
        return out.toString().trim();
    }

    private static void texts(android.view.View v, StringBuilder out, String already) {
        if (v instanceof android.widget.TextView) {
            String t = str(((android.widget.TextView) v).getText());
            if (!t.isEmpty() && !already.contains(t) && out.indexOf(t) < 0 && out.length() < 2000) out.append(t).append('\n');
        } else if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) texts(g.getChildAt(i), out, already);
        }
    }

    private String appName(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return String.valueOf(pm.getApplicationLabel(ai));
        } catch (Exception e) {
            return pkg;
        }
    }

    private static String str(CharSequence c) {
        return c == null ? "" : c.toString().trim();
    }
}
