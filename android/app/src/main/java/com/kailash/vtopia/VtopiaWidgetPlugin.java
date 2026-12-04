package com.kailash.vtopia;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.app.ActivityCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "VtopiaWidget",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class VtopiaWidgetPlugin extends Plugin {
    private static WeakReference<VtopiaWidgetPlugin> activeInstance = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    @PluginMethod
    public void updateSnapshot(PluginCall call) {
        String snapshot = call.getString("snapshot", "");
        Context context = getContext();
        WidgetState.saveSnapshot(context, snapshot);
        refreshWidgets(context);
        call.resolve();
    }

    @PluginMethod
    public void getLaunchTarget(PluginCall call) {
        JSObject ret = new JSObject();
        if (getActivity() instanceof MainActivity) {
            String target = ((MainActivity) getActivity()).consumePendingTarget();
            ret.put("target", target);
        } else {
            ret.put("target", (String) null);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void pinWidget(PluginCall call) {
        String kind = call.getString("kind", "class");
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }
        Context context = getContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null || !manager.isRequestPinAppWidgetSupported()) {
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }
        Class<?> cls = "exam".equals(kind) ? ExamWidgetProvider.class : ClassWidgetProvider.class;
        boolean requested = manager.requestPinAppWidget(new ComponentName(context, cls), null, null);
        ret.put("supported", true);
        ret.put("requested", requested);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        Context context = getContext();
        JSObject ret = new JSObject();
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            ret.put("versionCode", PackageInfoCompat.getLongVersionCode(info));
            ret.put("versionName", info.versionName != null ? info.versionName : "");
        } catch (Exception e) {
            ret.put("versionCode", 0);
            ret.put("versionName", "");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Only HTTPS URLs are supported.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open link.");
        }
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context context = getContext();
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= 33 && !SyncNotificationHelper.hasPermission(context)) {
            Activity activity = getActivity();
            if (activity != null) {
                ActivityCompat.requestPermissions(
                    activity,
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    4202
                );
            }
            ret.put("granted", false);
        } else {
            ret.put("granted", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void showSyncNotification(PluginCall call) {
        String title = call.getString("title", "Syncing VTOP");
        String message = call.getString("message", "");
        int progress = call.getInt("progress", 0);
        int max = call.getInt("max", 100);
        boolean indeterminate = Boolean.TRUE.equals(call.getBoolean("indeterminate", false));
        boolean ongoing = Boolean.TRUE.equals(call.getBoolean("ongoing", true));
        boolean done = Boolean.TRUE.equals(call.getBoolean("done", false));
        SyncNotificationHelper.show(
            getContext(),
            title,
            message,
            progress,
            max,
            indeterminate,
            ongoing,
            done
        );
        call.resolve();
    }

    @PluginMethod
    public void cancelSyncNotification(PluginCall call) {
        SyncNotificationHelper.cancel(getContext());
        call.resolve();
    }

    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermissionCallback");
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("camera") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void saveQrImage(PluginCall call) {
        String dataUrl = call.getString("dataUrl", "");
        String rawName = call.getString("fileName", "vtopia_timetable_qr.png");
        if (dataUrl == null || !dataUrl.contains(",")) {
            call.reject("Invalid QR image data.");
            return;
        }
        String safeName = rawName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safeName.toLowerCase().endsWith(".png")) {
            safeName = safeName + ".png";
        }
        try {
            String base64Part = dataUrl.substring(dataUrl.indexOf(',') + 1);
            byte[] pngBytes = Base64.decode(base64Part, Base64.DEFAULT);
            Context context = getContext();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Vtopia");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("Could not create Gallery entry.");
                    return;
                }
                try (OutputStream os = resolver.openOutputStream(uri)) {
                    if (os == null) {
                        call.reject("Could not open Gallery stream.");
                        return;
                    }
                    os.write(pngBytes);
                }
                values.clear();
                values.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, values, null, null);

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("method", "gallery");
                ret.put("location", "Pictures/Vtopia");
                call.resolve(ret);
                return;
            }

            File dir = new File(context.getCacheDir(), "shared_qr");
            if (!dir.exists()) dir.mkdirs();
            File outFile = new File(dir, safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(pngBytes);
            }
            Uri contentUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                outFile
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("image/png");
            shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(shareIntent, "Save or share QR code");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("method", "share");
            ret.put("location", "Share sheet");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save QR image.");
        }
    }

    @PluginMethod
    public void saveBackgroundCredentials(PluginCall call) {
        Context context = getContext();
        String username = call.getString("username", "");
        String password = call.getString("password", "");
        String semesterId = call.getString("semesterId", "");
        String apiBase = call.getString("apiBase", "");
        boolean saved = BackgroundCredentialStore.save(context, username, password, semesterId, apiBase);
        if (saved) {
            BackgroundSyncScheduler.syncSchedule(context);
        }
        JSObject ret = new JSObject();
        ret.put("saved", saved);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearBackgroundCredentials(PluginCall call) {
        Context context = getContext();
        BackgroundCredentialStore.clear(context);
        BackgroundSyncState.configure(context, false, BackgroundSyncState.getIntervalHours(context));
        BackgroundSyncState.clearAll(context);
        BackgroundSyncScheduler.syncSchedule(context);
        call.resolve();
    }

    @PluginMethod
    public void configureBackgroundSync(PluginCall call) {
        Context context = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int intervalHours = call.getInt("intervalHours", 12);
        BackgroundSyncState.configure(context, enabled, intervalHours);
        BackgroundSyncScheduler.syncSchedule(context);
        call.resolve(toStatusObject(context));
    }

    @PluginMethod
    public void getBackgroundSyncStatus(PluginCall call) {
        call.resolve(toStatusObject(getContext()));
    }

    @PluginMethod
    public void triggerBackgroundSyncNow(PluginCall call) {
        Context context = getContext();
        boolean hasCreds = BackgroundCredentialStore.hasCredentials(context);
        if (hasCreds) {
            BackgroundSyncScheduler.runNow(context);
        }
        JSObject ret = new JSObject();
        ret.put("queued", hasCreds);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateMarksBaseline(PluginCall call) {
        Context context = getContext();
        String semesterId = call.getString("semesterId", "");
        String marksJson = call.getString("marksJson", "");
        BackgroundCredentialStore.updateSemester(context, semesterId);
        BackgroundSyncState.updateMarksBaseline(context, semesterId, marksJson);
        call.resolve();
    }

    @PluginMethod
    public void consumePendingBackgroundSync(PluginCall call) {
        String payload = BackgroundSyncState.consumePendingSync(getContext());
        JSObject ret = new JSObject();
        ret.put("payload", payload);
        call.resolve(ret);
    }

    private PendingIntent todoReminderPendingIntent(Context context, String id, String text, String courseCode) {
        Intent intent = new Intent(context, TodoReminderReceiver.class);
        intent.putExtra(TodoReminderReceiver.EXTRA_TODO_ID, id);
        intent.putExtra(TodoReminderReceiver.EXTRA_TODO_TEXT, text);
        intent.putExtra(TodoReminderReceiver.EXTRA_TODO_COURSE, courseCode);
        int reqCode = 20000 + Math.abs((id != null ? id : "todo").hashCode() % 40000);
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    @PluginMethod
    public void scheduleTodoReminder(PluginCall call) {
        Context context = getContext();
        String id = call.getString("id", "");
        String text = call.getString("text", "");
        String courseCode = call.getString("courseCode", "");
        long triggerAtMs = call.getLong("triggerAtMs", 0L);

        JSObject ret = new JSObject();
        if (context == null || id.isEmpty() || text.isEmpty() || triggerAtMs <= System.currentTimeMillis()) {
            ret.put("scheduled", false);
            call.resolve(ret);
            return;
        }

        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) {
            ret.put("scheduled", false);
            call.resolve(ret);
            return;
        }

        PendingIntent pi = todoReminderPendingIntent(context, id, text, courseCode);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (alarmManager.canScheduleExactAlarms()) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        } else {
            alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        }

        ret.put("scheduled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelTodoReminder(PluginCall call) {
        Context context = getContext();
        String id = call.getString("id", "");
        if (context != null && !id.isEmpty()) {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                PendingIntent pi = todoReminderPendingIntent(context, id, "", "");
                alarmManager.cancel(pi);
            }
        }
        call.resolve();
    }

    private static JSObject toStatusObject(Context context) {
        JSONObject status = BackgroundSyncState.getStatusJson(context);
        JSObject ret = new JSObject();
        ret.put("enabled", status.optBoolean("enabled", false));
        ret.put("intervalHours", status.optInt("intervalHours", 12));
        ret.put("hasCredentials", status.optBoolean("hasCredentials", false));
        ret.put("lastRunAt", status.optLong("lastRunAt", 0L));
        ret.put("lastSuccessAt", status.optLong("lastSuccessAt", 0L));
        ret.put("lastStatus", status.optString("lastStatus", ""));
        ret.put("lastError", status.optString("lastError", ""));
        return ret;
    }

    public static void refreshWidgets(Context context) {
        if (context == null) return;
        WidgetScheduler.refreshAll(context);
    }

    public static boolean emitNavigate(String target) {
        VtopiaWidgetPlugin plugin = activeInstance.get();
        if (plugin == null || target == null || target.isEmpty()) return false;
        JSObject payload = new JSObject();
        payload.put("target", target);
        plugin.notifyListeners("widgetNavigate", payload);
        return true;
    }
}
