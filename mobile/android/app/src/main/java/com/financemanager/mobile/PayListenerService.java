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

    @Override
    public void onListenerConnected() {
        /* catch up on what's still in the notification shade */
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) for (StatusBarNotification sbn : active) handle(sbn, false);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        handle(sbn, true);
    }

    private void handle(StatusBarNotification sbn, boolean notify) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) return;
            Set<String> apps = WatchPrefs.apps(this);
            if (!apps.contains(pkg)) return;
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

            Bundle ex = n.extras;
            String title = str(ex.getCharSequence(Notification.EXTRA_TITLE));
            String text = str(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
            if (text.isEmpty()) text = str(ex.getCharSequence(Notification.EXTRA_TEXT));
            CharSequence[] lines = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (text.isEmpty() && lines != null) {
                StringBuilder b = new StringBuilder();
                for (CharSequence l : lines) b.append(l).append('\n');
                text = b.toString().trim();
            }
            String all = (title + "\n" + text).trim();
            if (all.isEmpty()) return;
            String name = appName(pkg);
            PendingStore.markRead(this, name);
            PayParser.Result r = PayParser.parse(all);
            long time = sbn.getPostTime();
            JSONObject item = PendingStore.item("app", pkg, name, title, text, time, r);
            if (!WatchPrefs.wanted(this, r)) {
                String why = WatchPrefs.reason(this, r);
                int res = PendingStore.addSkipped(this, item, why);
                PendingStore.log(this, name, res == PendingStore.FAILED ? "Error saving it: " + PendingStore.lastError
                    : res == PendingStore.DUPLICATE ? "Same message again within 2 min" : "Not added automatically: " + why);
                return;
            }
            /* the same notification re-posted or updated within 2 minutes: only once */
            int res = PendingStore.add(this, item, "app|" + pkg + "|" + all);
            boolean shown = res == PendingStore.ADDED && notify && Notifier.show(this, item);
            PendingStore.log(this, name, !notify && res == PendingStore.ADDED ? "Added to Notifications (was already in the shade)" : WatchPrefs.outcome(res, shown, this));
        } catch (Exception e) {
            PendingStore.log(this, sbn.getPackageName(), "Error: " + e.getClass().getSimpleName());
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
