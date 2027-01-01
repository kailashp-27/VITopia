package com.kailash.vtopia;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Periodic WorkManager worker that signs into VTOP headlessly, refreshes snapshots, and alerts on newly published marks.
 */
public class BackgroundSyncWorker extends Worker {
    public static final String KEY_MANUAL_TRIGGER = "manual_trigger";
    private static final int MAX_CAPTCHA_ATTEMPTS = 4;

    private static final class ApiErrorException extends Exception {
        final String code;
        final int statusCode;

        ApiErrorException(String code, String message, int statusCode) {
            super(message);
            this.code = code != null ? code : "";
            this.statusCode = statusCode;
        }
    }

    public BackgroundSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        boolean manualTrigger = getInputData().getBoolean(KEY_MANUAL_TRIGGER, false);
        if (!manualTrigger && !BackgroundSyncState.isEnabled(context)) {
            return Result.success();
        }

        BackgroundCredentialStore.Credentials creds = BackgroundCredentialStore.load(context);
        if (creds == null) {
            BackgroundSyncState.recordFailure(context, "missing_credentials", "Save your VTOP login to enable background sync.");
            return Result.success();
        }

        String apiBase = (creds.apiBase == null || creds.apiBase.isEmpty())
            ? "https://vtopia-chennai.vercel.app"
            : creds.apiBase;

        SyncNotificationHelper.show(context, "Syncing VTOP", "Connecting to VTOP…", 15, 100, false, true, false);

        try {
            JSONObject syncResult = performLoginAndSync(context, apiBase, creds);
            if (syncResult == null) {
                SyncNotificationHelper.cancel(context);
                return Result.success();
            }

            SyncNotificationHelper.show(context, "Syncing VTOP", "Fetching attendance & marks…", 60, 100, false, true, false);
            JSONObject data = syncResult.optJSONObject("data");
            String token = syncResult.optString("token", "");
            if (data == null) {
                SyncNotificationHelper.cancel(context);
                BackgroundSyncState.recordFailure(context, "invalid_response", "VTOP returned an empty snapshot.");
                return Result.retry();
            }

            JSONObject semObj = data.optJSONObject("semester");
            String resolvedSemesterId = semObj != null ? semObj.optString("id", creds.semesterId) : creds.semesterId;
            if (resolvedSemesterId != null && !resolvedSemesterId.isEmpty()) {
                BackgroundCredentialStore.updateSemester(context, resolvedSemesterId);
            }

            JSONArray nextMarks = data.optJSONArray("marks");
            List<String> newMarksCourses = BackgroundSyncState.findNewMarksCourses(context, resolvedSemesterId, nextMarks);
            if (nextMarks != null && resolvedSemesterId != null && !resolvedSemesterId.isEmpty()) {
                BackgroundSyncState.updateMarksBaseline(context, resolvedSemesterId, nextMarks.toString());
            }

            SyncNotificationHelper.show(context, "Syncing VTOP", "Fetching timetable & ODs…", 82, 100, false, true, false);
            JSONObject overview = fetchOptionalPost(apiBase + "/api/overview", token, resolvedSemesterId, "overview", 45000);
            SyncNotificationHelper.show(context, "Syncing VTOP", "Fetching academic calendar…", 92, 100, false, true, false);
            JSONObject calendar = fetchOptionalPost(apiBase + "/api/calendar", token, resolvedSemesterId, "calendar", 25000);

            JSONObject pendingBundle = new JSONObject();
            pendingBundle.put("data", data);
            if (overview != null) {
                pendingBundle.put("overview", overview);
            }
            if (calendar != null) {
                pendingBundle.put("calendar", calendar);
            }
            pendingBundle.put("syncedAt", System.currentTimeMillis());
            BackgroundSyncState.savePendingSync(context, pendingBundle.toString());

            refreshWidgetAttendance(context, data.optJSONArray("attendance"));

            if (!newMarksCourses.isEmpty()) {
                SyncNotificationHelper.showMarksAlert(context, newMarksCourses);
            }

            String statusLabel = newMarksCourses.isEmpty()
                ? "Synced properly"
                : ("New marks in " + newMarksCourses.size() + (newMarksCourses.size() == 1 ? " course" : " courses"));
            BackgroundSyncState.recordSuccess(context, statusLabel);

            SyncNotificationHelper.show(
                context,
                "Vtopia",
                "Synced properly",
                100,
                100,
                false,
                false,
                true
            );
            return Result.success();
        } catch (ApiErrorException apiErr) {
            SyncNotificationHelper.cancel(context);
            if ("INVALID_CREDENTIALS".equals(apiErr.code) || "LOCKED".equals(apiErr.code)) {
                BackgroundSyncState.recordFailure(context, "auth_failed", apiErr.getMessage());
                return Result.failure();
            }
            if ("GOOGLE_VERIFICATION_REQUIRED".equals(apiErr.code)) {
                BackgroundSyncState.recordFailure(context, "captcha_blocked", "Google verification required; sync manually in app.");
                return Result.success();
            }
            if ("RATE_LIMITED".equals(apiErr.code) || apiErr.statusCode >= 500) {
                BackgroundSyncState.recordFailure(context, "retry_later", apiErr.getMessage());
                return getRunAttemptCount() >= 2 ? Result.failure() : Result.retry();
            }
            BackgroundSyncState.recordFailure(context, "failed", apiErr.getMessage());
            return Result.success();
        } catch (IOException ioErr) {
            SyncNotificationHelper.cancel(context);
            BackgroundSyncState.recordFailure(context, "network_error", "Network unavailable during background sync.");
            return getRunAttemptCount() >= 2 ? Result.failure() : Result.retry();
        } catch (Exception err) {
            SyncNotificationHelper.cancel(context);
            BackgroundSyncState.recordFailure(context, "failed", err.getMessage() != null ? err.getMessage() : "Background sync failed.");
            return Result.failure();
        }
    }

    private JSONObject performLoginAndSync(
        Context context,
        String apiBase,
        BackgroundCredentialStore.Credentials creds
    ) throws Exception {
        for (int attempt = 0; attempt < MAX_CAPTCHA_ATTEMPTS; attempt++) {
            JSONObject challenge = getJson(apiBase + "/api/captcha", 25000);
            String image = challenge.optString("image", "");
            String captchaToken = challenge.optString("token", "");
            String answer = BackgroundCaptchaSolver.solve(context, image, attempt >= 2);
            if (answer == null || answer.length() != 6 || captchaToken.isEmpty()) {
                continue;
            }

            JSONObject body = new JSONObject();
            body.put("username", creds.username);
            body.put("password", creds.password);
            body.put("captcha", answer);
            body.put("token", captchaToken);
            if (creds.semesterId != null && !creds.semesterId.isEmpty()) {
                body.put("semesterId", creds.semesterId);
            }

            try {
                return postSyncNdjson(apiBase + "/api/sync", body.toString());
            } catch (ApiErrorException err) {
                if ("INVALID_CAPTCHA".equals(err.code) || "CAPTCHA_UNSUPPORTED".equals(err.code)) {
                    continue;
                }
                throw err;
            }
        }
        BackgroundSyncState.recordFailure(context, "captcha_uncertain", "Captcha could not be read automatically; will try next schedule.");
        return null;
    }

    private JSONObject fetchOptionalPost(
        String url,
        String token,
        String semesterId,
        String extractKey,
        int readTimeoutMs
    ) {
        if (token == null || token.isEmpty() || semesterId == null || semesterId.isEmpty()) {
            return null;
        }
        try {
            JSONObject req = new JSONObject();
            req.put("token", token);
            req.put("semesterId", semesterId);
            JSONObject res = postJson(url, req.toString(), readTimeoutMs);
            return res.optJSONObject(extractKey);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static JSONObject getJson(String urlString, int readTimeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(readTimeoutMs);
        conn.setRequestProperty("Accept", "application/json");
        try {
            int code = conn.getResponseCode();
            String raw = readStream(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());
            JSONObject json = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
            if (code >= 400) {
                throw new ApiErrorException(json.optString("code", ""), json.optString("message", "Request failed."), code);
            }
            return json;
        } finally {
            conn.disconnect();
        }
    }

    private static JSONObject postJson(String urlString, String payload, int readTimeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(readTimeoutMs);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "application/json");
        try {
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            String raw = readStream(code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream());
            JSONObject json = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
            if (code >= 400) {
                throw new ApiErrorException(json.optString("code", ""), json.optString("message", "Request failed."), code);
            }
            return json;
        } finally {
            conn.disconnect();
        }
    }

    private static JSONObject postSyncNdjson(String urlString, String payload) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(90000);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "application/x-ndjson, application/json");
        try {
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            InputStream stream = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
            if (stream == null) {
                throw new ApiErrorException("NETWORK_ERROR", "Empty response from sync server.", code);
            }
            if (code >= 400) {
                String raw = readStream(stream);
                JSONObject json = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
                throw new ApiErrorException(json.optString("code", ""), json.optString("message", "Sync failed."), code);
            }

            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.isEmpty()) continue;
                    JSONObject event = new JSONObject(trimmed);
                    String type = event.optString("type", "");
                    if ("error".equals(type)) {
                        throw new ApiErrorException(
                            event.optString("code", ""),
                            event.optString("message", "Sync failed."),
                            400
                        );
                    }
                    if ("result".equals(type)) {
                        return event;
                    }
                }
            }
            throw new ApiErrorException("INCOMPLETE_SYNC", "Sync finished without returning data.", 502);
        } finally {
            conn.disconnect();
        }
    }

    private static String readStream(InputStream is) throws IOException {
        if (is == null) return "";
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int len;
        try (InputStream stream = is) {
            while ((len = stream.read(buf)) != -1) {
                baos.write(buf, 0, len);
            }
        }
        return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void refreshWidgetAttendance(Context context, JSONArray attendance) {
        if (context == null || attendance == null) return;
        try {
            SharedPreferences prefs = context.getSharedPreferences("vtopia_widget_store", Context.MODE_PRIVATE);
            String raw = prefs.getString("snapshot_json", null);
            if (raw == null || raw.isEmpty()) return;

            JSONObject snapshot = new JSONObject(raw);
            JSONArray classes = snapshot.optJSONArray("classes");
            if (classes == null) return;

            Map<String, JSONObject> attMap = new HashMap<>();
            for (int i = 0; i < attendance.length(); i++) {
                JSONObject course = attendance.optJSONObject(i);
                if (course != null && course.has("code")) {
                    attMap.put(course.optString("code", "").toUpperCase(Locale.ROOT), course);
                }
            }

            for (int i = 0; i < classes.length(); i++) {
                JSONObject cls = classes.optJSONObject(i);
                if (cls == null) continue;
                JSONObject att = attMap.get(cls.optString("code", "").toUpperCase(Locale.ROOT));
                if (att == null) continue;
                int total = att.optInt("total", 0);
                int attended = att.optInt("attended", 0);
                if (total > 0) {
                    double pct = (attended * 100.0) / total;
                    cls.put("attendancePct", String.format(Locale.US, "%.1f", pct));
                    cls.put("attendanceWarning", pct < 75.0);
                } else if (att.has("percent") && !att.isNull("percent")) {
                    double pct = att.optDouble("percent", 0.0);
                    cls.put("attendancePct", String.format(Locale.US, "%.1f", pct));
                    cls.put("attendanceWarning", pct < 75.0);
                }
            }
            snapshot.put("updatedAt", System.currentTimeMillis());
            WidgetState.saveSnapshot(context, snapshot.toString());
            VtopiaWidgetPlugin.refreshWidgets(context);
        } catch (Exception ignored) {
        }
    }
}
