package com.financemanager.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;

/** New bank SMS → parse → if it is a payment, queue it and notify. Runs even when the app is closed. */
public class SmsReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        if (!WatchPrefs.smsOn(ctx)) return;
        try {
            SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (parts == null) return;
            /* long SMS arrive in pieces: join them per sender */
            Map<String, StringBuilder> bodies = new LinkedHashMap<>();
            Map<String, Long> times = new LinkedHashMap<>();
            for (SmsMessage m : parts) {
                if (m == null) continue;
                String from = String.valueOf(m.getDisplayOriginatingAddress());
                StringBuilder b = bodies.get(from);
                if (b == null) bodies.put(from, b = new StringBuilder());
                b.append(m.getMessageBody());
                /* when it arrived on this phone. The SMS centre's own timestamp can be hours off (wrong time zone at
                   some carriers), which made alerts look late and broke pairing with the bank app's notification. */
                if (!times.containsKey(from)) times.put(from, System.currentTimeMillis());
            }
            for (Map.Entry<String, StringBuilder> e : bodies.entrySet()) {
                String from = e.getKey(), body = e.getValue().toString();
                if (WatchPrefs.skipPersonal(ctx) && PayParser.looksPersonal(from)) continue;
                PayParser.Result r = PayParser.parse(body);
                Long t = times.get(from);
                long time = t == null || t <= 0 ? System.currentTimeMillis() : t;
                JSONObject item = PendingStore.item("sms", from, from, from, body, time, r);
                if (!WatchPrefs.wanted(ctx, r)) {
                    if (r.amount > 0) {
                        String why = WatchPrefs.reason(ctx, r);
                        int res = PendingStore.addSkipped(ctx, item, why);
                        /* an SMS with an amount the app couldn't place: still alert, as a possible transaction */
                        boolean maybe = res == PendingStore.ADDED && WatchPrefs.maybe(ctx, r, body, false) && Notifier.maybe(ctx, item);
                        PendingStore.log(ctx, "SMS " + from, "Not added automatically: " + why + (maybe ? " · possible transaction alert shown" : ""));
                    }
                    continue;
                }
                int res = PendingStore.add(ctx, item, "sms|" + from + "|" + body);
                boolean shown = res == PendingStore.ADDED && Notifier.show(ctx, item);
                if (res == PendingStore.ADDED) Reminders.track(ctx, item);
                PendingStore.log(ctx, "SMS " + from, WatchPrefs.outcome(res, shown, ctx));
            }
        } catch (Exception ignored) {
        }
    }
}
