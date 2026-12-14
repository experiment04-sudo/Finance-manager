package com.financemanager.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The reminder alarm, and setting it again after the phone restarts or the app is updated (Android clears alarms then). */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        if (!Reminders.ACTION.equals(a) && !Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        final PendingResult done = goAsync();
        new Thread(() -> {
            try {
                Reminders.run(ctx.getApplicationContext());
            } finally {
                done.finish();
            }
        }, "fm-remind").start();
    }
}
