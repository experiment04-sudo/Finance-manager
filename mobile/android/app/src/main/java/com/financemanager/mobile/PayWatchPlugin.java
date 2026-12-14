package com.financemanager.mobile;

import android.Manifest;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.provider.Telephony;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

@CapacitorPlugin(
    name = "PayWatch",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS }),
        @Permission(alias = "notify", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class PayWatchPlugin extends Plugin {

    /** The payment notification you tapped, kept until the app is unlocked and asks for it. */
    private static String tapId = null;

    @Override
    public void load() {
        Notifier.ensureChannel(getContext());
        WatchPrefs.dropOldPlainLog(getContext());
        rebind();
        Reminders.schedule(getContext());
        Intent i = getActivity().getIntent();
        if (i != null) handleOnNewIntent(i);
    }

    /** Notification tapped: tell the app which payment to open (kept until the app is unlocked and listening). */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String id = intent == null ? null : intent.getStringExtra(Notifier.EXTRA_ID);
        if (id == null) return;
        intent.removeExtra(Notifier.EXTRA_ID);
        tapId = id;
        JSObject d = new JSObject();
        d.put("id", id);
        notifyListeners("pendingTap", d, false);
    }

    /** Returns (once) the payment notification that opened the app. */
    @PluginMethod
    public void consumeTap(PluginCall call) {
        JSObject r = new JSObject();
        r.put("id", tapId);
        tapId = null;
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("listener", listenerEnabled());
        r.put("sms", getPermissionState("sms") == PermissionState.GRANTED);
        r.put("notify", Build.VERSION.SDK_INT < 33 || getPermissionState("notify") == PermissionState.GRANTED);
        r.put("notifyOn", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        r.put("smsOn", WatchPrefs.smsOn(getContext()));
        r.put("credits", WatchPrefs.credits(getContext()));
        r.put("skipPersonal", WatchPrefs.skipPersonal(getContext()));
        r.put("apps", new JSArray(new ArrayList<>(WatchPrefs.apps(getContext()))));
        r.put("waiting", PendingStore.count(getContext()));
        JSONObject meta = PendingStore.meta(getContext());
        JSONObject last = meta.optJSONObject("last");
        r.put("lastAt", last == null ? 0 : last.optLong("at", 0));
        r.put("lastApp", last == null ? "" : last.optString("app", ""));
        r.put("battery", batteryFree());
        r.put("batteryDone", WatchPrefs.batteryDone(getContext()));
        try {
            JSONArray lg = meta.optJSONArray("log");
            r.put("log", lg == null ? new JSArray() : new JSArray(lg.toString()));
        } catch (Exception e) {
            r.put("log", new JSArray());
        }
        r.put("maybe", WatchPrefs.maybeOn(getContext()));
        r.put("remindOn", WatchPrefs.remindOn(getContext()));
        r.put("remindFirst", WatchPrefs.remindFirst(getContext()));
        r.put("remindEvery", WatchPrefs.remindEvery(getContext()));
        r.put("remindDays", WatchPrefs.remindDays(getContext()));
        r.put("quiet", WatchPrefs.quiet(getContext()));
        r.put("remindWaiting", PendingStore.editReminders(getContext(), l -> l).length());
        r.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(r);
    }

    /** Some phones (Realme, OPPO, Xiaomi…) stop the notification reader in the background: ask Android to reconnect it. */
    private void rebind() {
        Reminders.rebind(getContext());
    }

    private boolean batteryFree() {
        if (Build.VERSION.SDK_INT < 23) return true;
        android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    /**
     * Asks Android "let Finance always run in the background?" (a yes/no dialog). If the phone
     * doesn't offer that dialog, opens the battery settings list instead.
     */
    @PluginMethod
    public void openBattery(PluginCall call) {
        Intent ask = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
        ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(ask);
            call.resolve();
            return;
        } catch (Exception ignored) {
        }
        Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(list);
        } catch (Exception e) {
            openAppInfo(call);
            return;
        }
        call.resolve();
    }

    /** "I've done this": for phones whose own background setting Android can't report. */
    @PluginMethod
    public void batteryDone(PluginCall call) {
        WatchPrefs.setBatteryDone(getContext(), !Boolean.FALSE.equals(call.getBoolean("done", true)));
        status(call);
    }

    @PluginMethod
    public void clearLog(PluginCall call) {
        PendingStore.clearLog(getContext());
        status(call);
    }

    private boolean listenerEnabled() {
        String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        if (flat == null) return false;
        ComponentName me = new ComponentName(getContext(), PayListenerService.class);
        for (String s : flat.split(":")) {
            ComponentName c = ComponentName.unflattenFromString(s);
            if (me.equals(c)) return true;
        }
        return false;
    }

    @PluginMethod
    public void openListenerSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** App info screen: on Android 13+ sideloaded apps must "Allow restricted settings" here first. */
    @PluginMethod
    public void openAppInfo(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void requestSms(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            WatchPrefs.setSmsOn(getContext(), true);
            status(call);
            return;
        }
        requestPermissionForAlias("sms", call, "smsDone");
    }

    @PermissionCallback
    private void smsDone(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) WatchPrefs.setSmsOn(getContext(), true);
        status(call);
    }

    @PluginMethod
    public void requestNotify(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notify") == PermissionState.GRANTED) {
            status(call);
            return;
        }
        requestPermissionForAlias("notify", call, "notifyDone");
    }

    @PermissionCallback
    private void notifyDone(PluginCall call) {
        status(call);
    }

    @PluginMethod
    public void setOptions(PluginCall call) {
        if (call.hasOption("smsOn")) WatchPrefs.setSmsOn(getContext(), Boolean.TRUE.equals(call.getBoolean("smsOn")));
        if (call.hasOption("credits")) WatchPrefs.setCredits(getContext(), Boolean.TRUE.equals(call.getBoolean("credits")));
        if (call.hasOption("maybe")) WatchPrefs.setMaybeOn(getContext(), Boolean.TRUE.equals(call.getBoolean("maybe")));
        if (call.hasOption("skipPersonal")) WatchPrefs.setSkipPersonal(getContext(), Boolean.TRUE.equals(call.getBoolean("skipPersonal")));
        if (call.hasOption("remindOn") || call.hasOption("remindFirst") || call.hasOption("remindEvery") || call.hasOption("remindDays") || call.hasOption("quiet")) {
            WatchPrefs.setRemind(getContext(),
                call.hasOption("remindOn") ? call.getBoolean("remindOn") : null,
                call.hasOption("remindFirst") ? call.getInt("remindFirst") : null,
                call.hasOption("remindEvery") ? call.getInt("remindEvery") : null,
                call.hasOption("remindDays") ? call.getInt("remindDays") : null,
                call.hasOption("quiet") ? call.getBoolean("quiet") : null);
            Reminders.settingsChanged(getContext());
        }
        if (call.hasOption("apps")) {
            Set<String> s = new HashSet<>();
            try {
                JSArray a = call.getArray("apps");
                for (int i = 0; i < a.length(); i++) s.add(a.getString(i));
            } catch (Exception ignored) {
            }
            WatchPrefs.setApps(getContext(), s);
        }
        status(call);
    }

    /** Apps on the phone you can pick from (those with a home-screen icon). */
    @PluginMethod
    public void listApps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> ris = pm.queryIntentActivities(main, 0);
        Set<String> seen = new HashSet<>();
        List<JSObject> out = new ArrayList<>();
        for (ResolveInfo ri : ris) {
            String pkg = ri.activityInfo.packageName;
            if (pkg.equals(getContext().getPackageName()) || !seen.add(pkg)) continue;
            JSObject o = new JSObject();
            o.put("pkg", pkg);
            o.put("name", String.valueOf(ri.loadLabel(pm)));
            o.put("system", (ri.activityInfo.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0);
            out.add(o);
        }
        Collections.sort(out, (a, b) -> a.getString("name", "").compareToIgnoreCase(b.getString("name", "")));
        JSObject r = new JSObject();
        r.put("apps", new JSArray(out));
        call.resolve(r);
    }

    /** Reads SMS from the inbox for the last N days so past payments can be reviewed in bulk. */
    @PluginMethod
    public void scanSms(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission is off", "NO_PERMISSION");
            return;
        }
        int days = Math.max(1, Math.min(365, call.getInt("days", 30)));
        long since = System.currentTimeMillis() - days * 86_400_000L;
        getBridge().execute(() -> {
            JSONArray list = new JSONArray();
            try (Cursor c = getContext().getContentResolver().query(
                Telephony.Sms.Inbox.CONTENT_URI,
                new String[] { Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE },
                Telephony.Sms.DATE + " > ?", new String[] { String.valueOf(since) },
                Telephony.Sms.DATE + " DESC")) {
                if (c != null) {
                    int n = 0;
                    while (c.moveToNext() && n < 5000) {
                        n++;
                        String from = c.getString(1), body = c.getString(2);
                        if (body == null) continue;
                        if (WatchPrefs.skipPersonal(getContext()) && PayParser.looksPersonal(from)) continue;
                        PayParser.Result r = PayParser.parse(body);
                        if (!WatchPrefs.wanted(getContext(), r) || r.amount <= 0) continue; /* old messages: only ones with an amount */
                        JSONObject it = PendingStore.item("sms", from, from, from, body, c.getLong(3), r);
                        it.put("id", "s" + c.getLong(0));
                        it.put("history", true);
                        list.put(it);
                    }
                }
                JSObject res = new JSObject();
                res.put("items", list);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Couldn't read SMS: " + e.getMessage());
            }
        });
    }

    /** What's waiting; it stays queued until ackPending confirms the app saved it. */
    @PluginMethod
    public void peekPending(PluginCall call) {
        rebind();
        try {
            call.resolve(JSObject.fromJSONObject(PendingStore.peekAll(getContext())));
        } catch (Exception e) {
            call.reject("Couldn't read detected payments");
        }
    }

    @PluginMethod
    public void ackPending(PluginCall call) {
        Set<String> ids = new HashSet<>();
        try {
            JSArray a = call.getArray("ids");
            for (int i = 0; i < a.length(); i++) ids.add(a.getString(i));
        } catch (Exception ignored) {
        }
        PendingStore.ack(getContext(), ids);
        call.resolve();
    }

    /**
     * The transactions still waiting in the app's Inbox. Reminders stop for every other one (you added or
     * ignored it), and its alert is cleared.
     */
    @PluginMethod
    public void setWaiting(PluginCall call) {
        Set<String> ids = new HashSet<>();
        try {
            JSArray a = call.getArray("ids");
            if (a == null) {
                call.reject("ids missing");
                return;
            }
            for (int i = 0; i < a.length(); i++) ids.add(a.getString(i));
        } catch (Exception e) {
            call.reject("bad ids");
            return;
        }
        getBridge().execute(() -> {
            Reminders.keepWaiting(getContext(), ids);
            call.resolve();
        });
    }

    /** Posts a sample reminder now. */
    @PluginMethod
    public void testReminder(PluginCall call) {
        JSObject r = new JSObject();
        r.put("shown", Reminders.test(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void clearNotifications(PluginCall call) {
        NotificationManagerCompat.from(getContext()).cancelAll();
        call.resolve();
    }

    @PluginMethod
    public void wipe(PluginCall call) {
        PendingStore.wipe(getContext());
        WatchPrefs.setApps(getContext(), new HashSet<>());
        WatchPrefs.setSmsOn(getContext(), false);
        Reminders.schedule(getContext());
        call.resolve();
    }
}
