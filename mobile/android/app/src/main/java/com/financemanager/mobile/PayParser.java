package com.financemanager.mobile;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads a bank SMS or app notification and decides whether it is a payment.
 * Kept deliberately simple and the same as parsePayment() in www/app.js: the app shows the
 * result as a suggestion only, and nothing is saved until you confirm it.
 */
final class PayParser {
    private PayParser() {}

    static final class Result {
        long amount = -1;        // in cents (paisa); -1 = no amount found
        String currency = "";
        String dir = "unknown";  // debit | credit | unknown
        String merchant = "";
        boolean otp = false;     // a one-time code message: never a payment
        boolean txn = false;     // reads like a completed transaction (even if no amount is shown)
        boolean promo = false;   // reads like an offer or ad
    }

    private static final String NUM = "([0-9][0-9,]*(?:\\.[0-9]{1,2})?)";
    private static final Pattern AMOUNT = Pattern.compile(
        "(?i)(?:\\b(rs\\.?|inr|pkr|usd|aed|sar|eur|gbp)|(₹|\\$|€|£))\\s?" + NUM + "|" + NUM + "\\s?(rs\\.?|inr|pkr|rupees)\\b");
    private static final Pattern NEAR_BALANCE = Pattern.compile(
        "(?i)(bal|balance|avl|available|limit|due|outstanding|minimum|min\\.?)[^0-9]{0,18}$");
    private static final Pattern OTP = Pattern.compile(
        "(?i)\\b(otp|one[- ]?time|verification code|passcode|security code|do not share|never share)\\b");
    private static final Pattern DEBIT = Pattern.compile(
        "(?i)\\b(debited|debit|spent|paid|sent|transferred|purchase[ds]?|withdrawn|withdrawal|charged|deducted|payment of|pos|txn of|dr|used at|has been used|bill paid)\\b");
    private static final Pattern CREDIT = Pattern.compile(
        "(?i)\\b(credited|received|deposited|refund(?:ed)?|cashback|reversed|cr|sent you|sent to you|transferred to you|paid you)\\b");
    /* "Amount: 1,500" / "amount of 500" with no currency written */
    private static final Pattern AMOUNT_WORD = Pattern.compile(
        "(?i)\\b(?:amount|amt)\\b(?:\\s+of)?\\s*[:=\\-]?\\s*([0-9][0-9,]{0,12}(?:\\.[0-9]{1,2})?)(?![0-9])");
    /* words of a payment that has happened */
    private static final Pattern TXN = Pattern.compile(
        "(?i)\\b(transaction|txn|trx|tid|trx ?id|ref(?:erence)? ?(?:no|number|#)|successful(?:ly)?|debited|credited|received|sent|transferred|paid|deposited|withdrawn|purchased?|refunded)\\b");
    /* offers and ads from the same apps */
    private static final Pattern PROMO = Pattern.compile(
        "(?i)\\b(offers?|win|won|winner|lucky|discount|deals?|sale|promo|coupon|voucher|limited time|hurry|download|install|invite|refer|rate us|survey|sign up|subscribe)\\b|[0-9]+ ?%|update (?:the|your) app");
    private static final Pattern MERCHANT = Pattern.compile(
        "(?i)\\b(?:at|to|towards|@)\\s+([A-Za-z0-9][A-Za-z0-9&.'_\\- ]{1,40}?)(?=\\s+(?:on|via|ref|from|using|with|dated|is|was|has|avl|bal|upi|txn|tid|at|completed|successful|successfully|done)\\b|[.,;:\\n(]|$)");
    /* who sent you money: "… from AHMED RAZA on …" or "Ahmed Ammar sent you PKR 1" */
    private static final Pattern FROM = Pattern.compile(
        "(?i)\\bfrom\\s+([A-Za-z][A-Za-z .'\\-]{1,40}?)(?=\\s+(?:on|via|ref|to|at|in|into|a/?c|account)\\b|[.,;:\\n(]|$)");
    private static final Pattern SENT_YOU = Pattern.compile(
        "(?im)^\\s*([A-Za-z][A-Za-z .'\\-]{1,40}?)\\s+(?:has\\s+)?(?:sent|transferred|paid)\\s+you\\b");
    private static final Pattern NOT_MERCHANT = Pattern.compile(
        "(?i)^(?:(?:your|ur|a/?c|ac|acct|account|card|you|the|beneficiary|mobile)\\b|(?:rs|inr|pkr|usd)\\b|[0-9₹$€£])");

    static Result parse(String text) {
        Result r = new Result();
        if (text == null) return r;
        String t = text.replace(' ', ' ');
        if (OTP.matcher(t).find()) {
            r.otp = true;
            return r;
        }

        Matcher m = AMOUNT.matcher(t);
        while (m.find()) {
            String before = t.substring(Math.max(0, m.start() - 30), m.start());
            if (NEAR_BALANCE.matcher(before).find()) continue;
            String num = m.group(3) != null ? m.group(3) : m.group(4);
            String cur = m.group(1) != null ? m.group(1) : m.group(2) != null ? m.group(2) : m.group(5);
            long c = toCents(num);
            if (c <= 0) continue;
            r.amount = c;
            r.currency = cur == null ? "" : cur.replace(".", "");
            break;
        }
        if (r.amount < 0) {
            Matcher w = AMOUNT_WORD.matcher(t);
            while (w.find()) {
                String before = t.substring(Math.max(0, w.start() - 30), w.start());
                if (NEAR_BALANCE.matcher(before).find()) continue;
                long c = toCents(w.group(1));
                if (c > 0) { r.amount = c; break; }
            }
        }
        r.txn = TXN.matcher(t).find();
        r.promo = PROMO.matcher(t).find();

        Matcher d = DEBIT.matcher(t), c = CREDIT.matcher(t);
        boolean hasD = d.find(), hasC = c.find();
        /* "Ali sent you Rs 500": the credit phrase starts where "sent" does, so it counts as money in */
        if (hasD && (!hasC || d.start() < c.start())) r.dir = "debit";
        else if (hasC) r.dir = "credit";

        Matcher mm = MERCHANT.matcher(t);
        while (mm.find()) {
            String name = mm.group(1).trim();
            if (name.length() < 2 || NOT_MERCHANT.matcher(name).find()) continue;
            r.merchant = name;
            break;
        }
        if (r.merchant.isEmpty() && "credit".equals(r.dir)) {
            for (Pattern p : new Pattern[] { SENT_YOU, FROM }) {
                Matcher f = p.matcher(t);
                if (f.find()) {
                    String name = f.group(1).trim();
                    if (name.length() >= 2 && !NOT_MERCHANT.matcher(name).find()) {
                        r.merchant = name;
                        break;
                    }
                }
            }
        }
        return r;
    }

    static long toCents(String num) {
        if (num == null) return -1;
        try {
            double v = Double.parseDouble(num.replace(",", ""));
            if (!(v > 0) || v > 1e12) return -1;
            return Math.round(v * 100);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** A sender that is a plain phone number is usually a person, not a bank. */
    static boolean looksPersonal(String sender) {
        if (sender == null) return false;
        String s = sender.replaceAll("[\\s-]", "");
        return s.matches("\\+?\\d{10,}");
    }

    static String formatAmount(long cents) {
        if (cents % 100 == 0) return String.format(java.util.Locale.US, "%,d", cents / 100);
        return String.format(java.util.Locale.US, "%,.2f", cents / 100.0);
    }
}
