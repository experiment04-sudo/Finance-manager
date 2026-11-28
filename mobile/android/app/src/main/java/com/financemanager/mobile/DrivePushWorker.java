package com.financemanager.mobile;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.concurrent.TimeUnit;

/** Uploads the latest encrypted file to Google Drive as soon as there is internet, even if the app is closed. */
public class DrivePushWorker extends Worker {
    static final String NAME = "fm-drive-push";

    public DrivePushWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void enqueue(Context ctx) {
        OneTimeWorkRequest w = new OneTimeWorkRequest.Builder(DrivePushWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build();
        WorkManager.getInstance(ctx).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, w);
    }

    static void cancel(Context ctx) { WorkManager.getInstance(ctx).cancelUniqueWork(NAME); }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        if (!DriveClient.prefs(ctx).getBoolean("connected", false)) return Result.success();
        try {
            DriveClient.push(ctx);
            /* something newer was staged during the upload: go again */
            if (DriveClient.prefs(ctx).getBoolean("pending", false) && !DriveClient.prefs(ctx).getBoolean("needsMerge", false)) enqueue(ctx);
            return Result.success();
        } catch (DriveClient.NeedsConsent | DriveClient.NotSetUp e) {
            DriveClient.prefs(ctx).edit().putString("lastError", e.getMessage()).apply();
            return Result.failure();
        } catch (DriveClient.Http e) {
            DriveClient.prefs(ctx).edit().putString("lastError", e.getMessage()).apply();
            return e.code >= 500 || e.code == 429 || e.code == 403 ? Result.retry() : Result.failure();
        } catch (Exception e) {
            /* network trouble: WorkManager tries again with growing gaps */
            return getRunAttemptCount() < 20 ? Result.retry() : Result.failure();
        }
    }
}
