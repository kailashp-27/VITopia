package com.kailash.vtopia;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

@CapacitorPlugin(name = "VtopiaWidget")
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
