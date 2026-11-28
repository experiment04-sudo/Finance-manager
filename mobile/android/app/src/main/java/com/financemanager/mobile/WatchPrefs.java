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

    /** Also suggest money coming in (refunds, transfers received). Off by default. */
    static boolean credits(Context c) {
        return p(c).getBoolean("credits", false);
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

    static boolean wanted(Context c, PayParser.Result r) {
        if (r.amount <= 0) return false;
        if ("debit".equals(r.dir)) return true;
        return "credit".equals(r.dir) && credits(c);
    }
}
