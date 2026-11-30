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
        if ("credit".equals(r.dir) && !credits(c)) return "Money received (turned off in settings)";
        if (r.txn && r.promo) return "Looks like an offer or ad";
        if (r.amount <= 0) return "No amount, and it doesn't read like a payment";
        return "Doesn't read like a payment";
    }

    /** Earlier versions kept the log and "last read" here, unencrypted: remove them (they now live in the encrypted store). */
    static void dropOldPlainLog(Context c) {
        p(c).edit().remove("log").remove("lastAt").remove("lastApp").apply();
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
        if (r.otp) return false;
        if ("credit".equals(r.dir) && !credits(c)) return false;
        if (r.amount > 0 && !"unknown".equals(r.dir)) return true;
        /* a payment without a readable amount (or direction): still ask you, you fill in the rest; offers and ads don't count */
        return r.txn && !r.promo;
    }
}
