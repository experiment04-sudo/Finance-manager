package com.financemanager.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.HashSet;
import java.util.Set;

/** Which apps to watch and whether SMS detection is on. Settings only, no payment data. */
final class WatchPrefs {
    private static final String NAME = "fm_watch";

    private WatchPrefs() {}

    private static SharedPreferences p(Context c) {
        return c.getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    static Set<String> apps(Context c) {
        return new HashSet<>(p(c).getStringSet("apps", new HashSet<>()));
    }

    static void setApps(Context c, Set<String> apps) {
        p(c).edit().putStringSet("apps", new HashSet<>(apps)).apply();
    }

    static boolean smsOn(Context c) {
        return p(c).getBoolean("sms", false);
    }

    static void setSmsOn(Context c, boolean on) {
        p(c).edit().putBoolean("sms", on).apply();
    }

    /** Also suggest money coming in (a friend paying you back, refunds). On by default. */
    static boolean credits(Context c) {
        return p(c).getBoolean("credits", true);
    }

    static void setCredits(Context c, boolean on) {
        p(c).edit().putBoolean("credits", on).apply();
    }

    /** Skip SMS from plain phone numbers (people, not banks). On by default. */
    static boolean skipPersonal(Context c) {
        return p(c).getBoolean("skipPersonal", true);
    }

    static void setSkipPersonal(Context c, boolean on) {
        p(c).edit().putBoolean("skipPersonal", on).apply();
    }

    /** Why a message wasn't suggested, in words shown to you. */
    static String reason(Context c, PayParser.Result r) {
        if (r.otp) return "One-time code";
        if (r.amount <= 0) return "No amount found";
        if ("credit".equals(r.dir) && !credits(c)) return "Money received (turned off in settings)";
        return "Couldn't tell if money went out or came in";
    }

    /** Remembers the last notification read from a watched app, so Settings can show detection is working. */
    static void markRead(Context c, String appName) {
        p(c).edit().putLong("lastAt", System.currentTimeMillis()).putString("lastApp", appName).apply();
    }

    static long lastAt(Context c) {
        return p(c).getLong("lastAt", 0);
    }

    static String lastApp(Context c) {
        return p(c).getString("lastApp", "");
    }

    /** Detection log: time, where from and what happened. No amounts or message text. */
    static void log(Context c, String from, String what) {
        try {
            org.json.JSONArray a = new org.json.JSONArray(p(c).getString("log", "[]"));
            a.put(new org.json.JSONObject().put("t", System.currentTimeMillis()).put("from", from).put("what", what));
            while (a.length() > 30) a.remove(0);
            p(c).edit().putString("log", a.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    static String logJson(Context c) {
        return p(c).getString("log", "[]");
    }

    static void clearLog(Context c) {
        p(c).edit().remove("log").apply();
    }

    static boolean batteryDone(Context c) {
        return p(c).getBoolean("batteryDone", false);
    }

    static void setBatteryDone(Context c, boolean on) {
        p(c).edit().putBoolean("batteryDone", on).apply();
    }

    static String outcome(int res, boolean shown, Context c) {
        if (res == PendingStore.DUPLICATE) return "Same message again within 2 min: not added twice";
        if (res == PendingStore.FAILED) return "Error saving it: " + PendingStore.lastError;
        return "Added to Notifications" + (shown ? " · alert shown" : " · alert not shown (notifications off for Finance)");
    }

    static boolean wanted(Context c, PayParser.Result r) {
        if (r.amount <= 0) return false;
        if ("debit".equals(r.dir)) return true;
        return "credit".equals(r.dir) && credits(c);
    }
}
