package com.kailash.vtopia;

import android.content.Context;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

/**
 * Schedules and triggers periodic WorkManager background sync jobs (12h or 24h).
 */
public final class BackgroundSyncScheduler {
    private static final String PERIODIC_WORK_NAME = "vtopia_background_sync_periodic";
    private static final String ONE_TIME_WORK_NAME = "vtopia_background_sync_manual";

    private BackgroundSyncScheduler() {}

    public static void syncSchedule(Context context) {
        if (context == null) return;
        boolean enabled = BackgroundSyncState.isEnabled(context);
        int intervalHours = BackgroundSyncState.getIntervalHours(context);
        WorkManager manager = WorkManager.getInstance(context);

        if (!enabled || !BackgroundCredentialStore.hasCredentials(context)) {
            manager.cancelUniqueWork(PERIODIC_WORK_NAME);
            return;
        }

        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();

        long flexHours = Math.max(1L, Math.min(2L, intervalHours / 6L));
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            BackgroundSyncWorker.class,
            intervalHours,
            TimeUnit.HOURS,
            flexHours,
            TimeUnit.HOURS
        )
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build();

        manager.enqueueUniquePeriodicWork(
            PERIODIC_WORK_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        );
    }

    public static void runNow(Context context) {
        if (context == null || !BackgroundCredentialStore.hasCredentials(context)) return;
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();
        Data input = new Data.Builder()
            .putBoolean(BackgroundSyncWorker.KEY_MANUAL_TRIGGER, true)
            .build();

        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(BackgroundSyncWorker.class)
            .setConstraints(constraints)
            .setInputData(input)
            .build();

        WorkManager.getInstance(context).enqueueUniqueWork(
            ONE_TIME_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request
        );
    }
}
