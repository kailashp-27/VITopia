package com.kailash.vtopia;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Manages background sync configuration, run history, marks diff baseline, and pending snapshots.
 */
public final class BackgroundSyncState {
    private static final String PREFS_NAME = "vtopia_bg_sync_state";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_INTERVAL_HOURS = "interval_hours";
    private static final String KEY_LAST_RUN_AT = "last_run_at";
    private static final String KEY_LAST_SUCCESS_AT = "last_success_at";
    private static final String KEY_LAST_STATUS = "last_status";
    private static final String KEY_LAST_ERROR = "last_error";
    private static final String KEY_BASELINE_SEMESTER = "baseline_semester";
    private static final String KEY_BASELINE_MARKS = "baseline_marks_json";
    private static final String KEY_PENDING_SYNC = "pending_sync_json";

    private BackgroundSyncState() {}

    public static int normalizeIntervalHours(int hours) {
        return hours == 24 ? 24 : 12;
    }

    public static boolean isEnabled(Context context) {
        if (context == null) return false;
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false);
    }

    public static int getIntervalHours(Context context) {
        if (context == null) return 12;
        return normalizeIntervalHours(
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getInt(KEY_INTERVAL_HOURS, 12)
        );
    }

    public static void configure(Context context, boolean enabled, int intervalHours) {
        if (context == null) return;
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putInt(KEY_INTERVAL_HOURS, normalizeIntervalHours(intervalHours))
            .apply();
    }

    public static void recordFailure(Context context, String status, String error) {
        if (context == null) return;
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_LAST_RUN_AT, System.currentTimeMillis())
            .putString(KEY_LAST_STATUS, status != null ? status : "failed")
            .putString(KEY_LAST_ERROR, error != null ? error : "")
            .apply();
    }

    public static void recordSuccess(Context context, String summary) {
        if (context == null) return;
        long now = System.currentTimeMillis();
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_LAST_RUN_AT, now)
            .putLong(KEY_LAST_SUCCESS_AT, now)
            .putString(KEY_LAST_STATUS, summary != null && !summary.isEmpty() ? summary : "success")
            .putString(KEY_LAST_ERROR, "")
            .apply();
    }

    public static JSONObject getStatusJson(Context context) {
        JSONObject out = new JSONObject();
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            out.put("enabled", prefs.getBoolean(KEY_ENABLED, false));
            out.put("intervalHours", normalizeIntervalHours(prefs.getInt(KEY_INTERVAL_HOURS, 12)));
            out.put("hasCredentials", BackgroundCredentialStore.hasCredentials(context));
            out.put("lastRunAt", prefs.getLong(KEY_LAST_RUN_AT, 0L));
            out.put("lastSuccessAt", prefs.getLong(KEY_LAST_SUCCESS_AT, 0L));
            out.put("lastStatus", prefs.getString(KEY_LAST_STATUS, ""));
            out.put("lastError", prefs.getString(KEY_LAST_ERROR, ""));
        } catch (Exception ignored) {
        }
        return out;
    }

    private static String courseKey(JSONObject course) {
        if (course == null) return "";
        return course.optString("code", "") + "|" + course.optString("type", "");
    }

    private static String componentKey(JSONObject comp) {
        if (comp == null) return "";
        return comp.optString("name", "").trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
    }

    private static boolean hasFiniteScore(JSONObject comp) {
        if (comp == null || comp.isNull("scored")) return false;
        Object raw = comp.opt("scored");
        return raw instanceof Number && Double.isFinite(((Number) raw).doubleValue());
    }

    /**
     * Compares incoming marks against the stored semester baseline matching src/marks-updates.js.
     */
    public static synchronized List<String> findNewMarksCourses(Context context, String semesterId, JSONArray nextMarks) {
        List<String> updatedTitles = new ArrayList<>();
        if (context == null || semesterId == null || semesterId.trim().isEmpty() || nextMarks == null) {
            return updatedTitles;
        }
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String prevSem = prefs.getString(KEY_BASELINE_SEMESTER, "");
        String prevRaw = prefs.getString(KEY_BASELINE_MARKS, null);
        if (!semesterId.trim().equals(prevSem) || prevRaw == null || prevRaw.isEmpty()) {
            return updatedTitles;
        }

        try {
            JSONArray prevMarks = new JSONArray(prevRaw);
            Map<String, Map<String, Double>> prevScores = new HashMap<>();
            for (int i = 0; i < prevMarks.length(); i++) {
                JSONObject course = prevMarks.optJSONObject(i);
                if (course == null) continue;
                Map<String, Double> comps = new HashMap<>();
                JSONArray compArr = course.optJSONArray("components");
                if (compArr != null) {
                    for (int j = 0; j < compArr.length(); j++) {
                        JSONObject comp = compArr.optJSONObject(j);
                        if (hasFiniteScore(comp)) {
                            comps.put(componentKey(comp), comp.optDouble("scored"));
                        }
                    }
                }
                prevScores.put(courseKey(course), comps);
            }

            Set<String> seenTitles = new HashSet<>();
            for (int i = 0; i < nextMarks.length(); i++) {
                JSONObject course = nextMarks.optJSONObject(i);
                if (course == null) continue;
                Map<String, Double> oldComps = prevScores.get(courseKey(course));
                JSONArray compArr = course.optJSONArray("components");
                if (compArr == null) continue;

                boolean changed = false;
                for (int j = 0; j < compArr.length(); j++) {
                    JSONObject comp = compArr.optJSONObject(j);
                    if (!hasFiniteScore(comp)) continue;
                    double nextVal = comp.optDouble("scored");
                    String cKey = componentKey(comp);
                    if (oldComps == null || !oldComps.containsKey(cKey) || Math.abs(oldComps.get(cKey) - nextVal) > 1e-6) {
                        changed = true;
                        break;
                    }
                }
                if (changed) {
                    String title = course.optString("title", "").trim();
                    if (title.isEmpty()) title = course.optString("code", "").trim();
                    if (!title.isEmpty() && seenTitles.add(title)) {
                        updatedTitles.add(title);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return updatedTitles;
    }

    public static synchronized void updateMarksBaseline(Context context, String semesterId, String marksJson) {
        if (context == null || semesterId == null || semesterId.trim().isEmpty() || marksJson == null || marksJson.isEmpty()) {
            return;
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_BASELINE_SEMESTER, semesterId.trim())
            .putString(KEY_BASELINE_MARKS, marksJson)
            .apply();
    }

    public static synchronized void savePendingSync(Context context, String payloadJson) {
        if (context == null || payloadJson == null || payloadJson.isEmpty()) return;
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PENDING_SYNC, payloadJson)
            .apply();
    }

    public static synchronized String consumePendingSync(Context context) {
        if (context == null) return null;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String pending = prefs.getString(KEY_PENDING_SYNC, null);
        if (pending != null) {
            prefs.edit().remove(KEY_PENDING_SYNC).apply();
        }
        return pending;
    }

    public static synchronized void clearAll(Context context) {
        if (context == null) return;
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply();
    }
}
