package com.kailash.vtopia;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.text.TextUtils;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.List;

public final class SyncNotificationHelper {
    public static final String CHANNEL_ID = "vtopia_sync_progress";
    public static final String ALERTS_CHANNEL_ID = "vtopia_sync_alerts";
    public static final String TODO_CHANNEL_ID = "vtopia_todo_reminders";
    public static final int NOTIFICATION_ID = 4201;
    public static final int MARKS_ALERT_NOTIFICATION_ID = 4203;

    private SyncNotificationHelper() {}

    public static boolean hasPermission(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT < 33) return true;
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static void createChannelIfMissing(
        Context context,
        String id,
        String name,
        String description,
        int importance,
        boolean showBadge
    ) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(id) != null) return;
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.setDescription(description);
        channel.setShowBadge(showBadge);
        manager.createNotificationChannel(channel);
    }

    public static void ensureChannel(Context context) {
        createChannelIfMissing(
            context,
            CHANNEL_ID,
            "VTOP Sync Progress",
            "Shows live sync progress and completion status",
            NotificationManager.IMPORTANCE_LOW,
            false
        );
    }

    public static void ensureAlertsChannel(Context context) {
        createChannelIfMissing(
            context,
            ALERTS_CHANNEL_ID,
            "New Marks & Sync Alerts",
            "Alerts when new VTOP marks are published during background sync",
            NotificationManager.IMPORTANCE_DEFAULT,
            true
        );
    }

    public static void showMarksAlert(Context context, List<String> courseTitles) {
        if (context == null || courseTitles == null || courseTitles.isEmpty() || !hasPermission(context)) {
            return;
        }
        ensureAlertsChannel(context);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launchIntent.putExtra(MainActivity.EXTRA_WIDGET_TARGET, "marks");
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            MARKS_ALERT_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String body = TextUtils.join(", ", courseTitles);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, ALERTS_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_vtopia)
            .setContentTitle("New marks published.")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(contentIntent)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true);

        try {
            NotificationManagerCompat.from(context).notify(MARKS_ALERT_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    public static void show(
        Context context,
        String title,
        String message,
        int progress,
        int max,
        boolean indeterminate,
        boolean ongoing,
        boolean done
    ) {
        if (context == null || !hasPermission(context)) return;
        ensureChannel(context);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "Vtopia";
        String safeMessage = (message != null && !message.trim().isEmpty()) ? message.trim() : "Syncing VTOP…";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_vtopia)
            .setContentTitle(safeTitle)
            .setContentText(safeMessage)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeMessage))
            .setContentIntent(contentIntent)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing);

        if (done) {
            builder.setProgress(0, 0, false);
        } else {
            int safeMax = Math.max(1, max);
            int safeProgress = Math.max(0, Math.min(safeMax, progress));
            builder.setProgress(safeMax, safeProgress, indeterminate);
        }

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    public static void cancel(Context context) {
        if (context == null) return;
        try {
            NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
    }

    public static void ensureTodoChannel(Context context) {
        createChannelIfMissing(
            context,
            TODO_CHANNEL_ID,
            "To-Do Reminders",
            "Reminders for due tasks and assignments",
            NotificationManager.IMPORTANCE_HIGH,
            true
        );
    }

    public static void showTodoReminder(
        Context context,
        String todoId,
        String text,
        String courseCode
    ) {
        if (context == null || TextUtils.isEmpty(text) || !hasPermission(context)) {
            return;
        }
        ensureTodoChannel(context);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launchIntent.putExtra(MainActivity.EXTRA_WIDGET_TARGET, "notes-todo");
        int notifId = 10000 + Math.abs((todoId != null ? todoId : text).hashCode() % 40000);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notifId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = (courseCode != null && !courseCode.trim().isEmpty())
            ? "To-Do · " + courseCode.trim()
            : "To-Do Reminder";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, TODO_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_vtopia)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(contentIntent)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true);

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build());
        } catch (SecurityException ignored) {
        }
    }
}
