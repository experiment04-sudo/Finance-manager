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

    /** Alert "possible transaction" for messages that look money-related but couldn't be read fully. On by default. */
    static boolean maybeOn(Context c) {
        return p(c).getBoolean("maybe", true);
    }

    static void setMaybeOn(Context c, boolean on) {
        p(c).edit().putBoolean("maybe", on).apply();
    }

    /* money words a bank or wallet app uses even when the app can't tell the amount or which way it went */
    private static final java.util.regex.Pattern MONEY = java.util.regex.Pattern.compile(
        "(?i)\\b(wallet|balance|account|a/c|acct|payment|transfer|transaction|money|funds?|top ?-?up|bill|ibft|raast|debit|credit|withdraw\\w*|deposit\\w*|cash)\\b");

    /**
     * A message that wasn't suggested, but still looks like money moved: it has an amount, or (for a watched app's
     * notification) money words. You get a "possible transaction" alert for it, so nothing slips by unnoticed.
     * Never for one-time codes, offers and ads, or money received when that's turned off.
     */
    static boolean maybe(Context c, PayParser.Result r, String text, boolean fromApp) {
        if (!maybeOn(c) || r.otp || r.promo) return false;
        if ("credit".equals(r.dir) && !credits(c)) return false;
        if (r.amount > 0 || r.txn) return true;
        return fromApp && text != null && MONEY.matcher(text).find();
    }

    /* Reminders for transactions you haven't added or ignored (Settings → Payment detection → Reminders) */
    static final int[] REMIND_FIRST = { 30, 60, 120, 240 };      /* minutes */
    static final int[] REMIND_EVERY = { 3, 6, 12, 24 };          /* hours */
    static final int[] REMIND_DAYS = { 1, 3, 7 };

    static boolean remindOn(Context c) {
        return p(c).getBoolean("remindOn", true);
    }

    static int remindFirst(Context c) {
        return pick(p(c).getInt("remindFirst", 60), REMIND_FIRST, 60);
    }

    static int remindEvery(Context c) {
        return pick(p(c).getInt("remindEvery", 6), REMIND_EVERY, 6);
    }

    static int remindDays(Context c) {
        return pick(p(c).getInt("remindDays", 3), REMIND_DAYS, 3);
    }

    /** No reminders between 10 PM and 8 AM. */
    static boolean quiet(Context c) {
        return p(c).getBoolean("quiet", true);
    }

    static void setRemind(Context c, Boolean on, Integer first, Integer every, Integer days, Boolean quiet) {
        SharedPreferences.Editor e = p(c).edit();
        if (on != null) e.putBoolean("remindOn", on);
        if (first != null) e.putInt("remindFirst", pick(first, REMIND_FIRST, 60));
        if (every != null) e.putInt("remindEvery", pick(every, REMIND_EVERY, 6));
        if (days != null) e.putInt("remindDays", pick(days, REMIND_DAYS, 3));
        if (quiet != null) e.putBoolean("quiet", quiet);
        e.apply();
    }

    private static int pick(int v, int[] allowed, int dflt) {
        for (int a : allowed) if (a == v) return v;
        return dflt;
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
