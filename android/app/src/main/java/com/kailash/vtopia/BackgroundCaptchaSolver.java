package com.kailash.vtopia;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Headless fixed-layout VTOP captcha reader matching src/captcha-reader.js for background workers.
 */
public final class BackgroundCaptchaSolver {
    private static final String LABELS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final Pattern DATA_URL_PATTERN =
        Pattern.compile("^data:image/(png|jpe?g);base64,([a-zA-Z0-9+/=\\s]+)$");

    private static volatile double[][] cachedWeights = null;
    private static volatile double[] cachedBiases = null;

    private BackgroundCaptchaSolver() {}

    private static synchronized boolean ensureModelLoaded(Context context) {
        if (cachedWeights != null && cachedBiases != null) return true;
        try (InputStream is = context.getResources().openRawResource(R.raw.vtop_model)) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int len;
            while ((len = is.read(buf)) != -1) {
                baos.write(buf, 0, len);
            }
            JSONObject model = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
            JSONArray weightsArr = model.getJSONArray("weights");
            JSONArray biasesArr = model.getJSONArray("biases");
            if (weightsArr.length() != 528 || biasesArr.length() != LABELS.length()) {
                return false;
            }
            double[][] weights = new double[528][LABELS.length()];
            for (int r = 0; r < 528; r++) {
                JSONArray row = weightsArr.getJSONArray(r);
                for (int c = 0; c < LABELS.length(); c++) {
                    weights[r][c] = row.getDouble(c);
                }
            }
            double[] biases = new double[LABELS.length()];
            for (int c = 0; c < LABELS.length(); c++) {
                biases[c] = biasesArr.getDouble(c);
            }
            cachedWeights = weights;
            cachedBiases = biases;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Attempts to decode and solve the 6-character VTOP captcha. Returns null when uncertain.
     */
    public static String solve(Context context, String dataUrl) {
        if (context == null || dataUrl == null) return null;
        Matcher m = DATA_URL_PATTERN.matcher(dataUrl.trim());
        if (!m.matches()) return null;
        if (!ensureModelLoaded(context)) return null;

        Bitmap raw = null;
        Bitmap scaled = null;
        try {
            byte[] bytes = Base64.decode(m.group(2), Base64.DEFAULT);
            raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (raw == null || raw.getWidth() <= 0 || raw.getHeight() <= 0) return null;
            double aspect = (double) raw.getWidth() / raw.getHeight();
            if (Math.abs(aspect - 5.0) > 0.2) return null;

            scaled = (raw.getWidth() == 200 && raw.getHeight() == 40)
                ? raw
                : Bitmap.createScaledBitmap(raw, 200, 40, true);

            int[] pixels = new int[200 * 40];
            scaled.getPixels(pixels, 0, 200, 0, 0, 200, 40);

            int[] saturation = new int[200 * 40];
            int ink = 0;
            for (int i = 0; i < pixels.length; i++) {
                int px = pixels[i];
                int r = Color.red(px);
                int g = Color.green(px);
                int b = Color.blue(px);
                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                int sat = max > 0 ? Math.round(((max - min) * 255f) / max) : 0;
                saturation[i] = sat;
                if (sat > 100) ink++;
            }
            if (ink < 60) return null;

            StringBuilder result = new StringBuilder(6);
            int[] glyphRaw = new int[528];
            int[] binary = new int[528];
            double[][] weights = cachedWeights;
            double[] biases = cachedBiases;

            for (int i = 0; i < 6; i++) {
                int left = (i + 1) * 25 + 2;
                int top = 8 + 5 * (i % 2);
                int idx = 0;
                long sum = 0;
                for (int y = top; y < top + 22; y++) {
                    for (int x = left; x < left + 24; x++) {
                        int val = saturation[y * 200 + x];
                        glyphRaw[idx++] = val;
                        sum += val;
                    }
                }
                double mean = sum / 528.0;
                for (int k = 0; k < 528; k++) {
                    binary[k] = glyphRaw[k] > mean ? 1 : 0;
                }

                double[] scores = new double[LABELS.length()];
                System.arraycopy(biases, 0, scores, 0, scores.length);
                for (int row = 0; row < 528; row++) {
                    if (binary[row] == 0) continue;
                    double[] wRow = weights[row];
                    for (int col = 0; col < scores.length; col++) {
                        scores[col] += wRow[col];
                    }
                }

                double highest = Double.NEGATIVE_INFINITY;
                for (double s : scores) {
                    if (s > highest) highest = s;
                }
                double expSum = 0.0;
                double[] probs = new double[scores.length];
                for (int col = 0; col < scores.length; col++) {
                    double e = Math.exp(scores[col] - highest);
                    probs[col] = e;
                    expSum += e;
                }

                int bestIdx = 0;
                int secondIdx = 1;
                if (probs[secondIdx] > probs[bestIdx]) {
                    bestIdx = 1;
                    secondIdx = 0;
                }
                for (int col = 2; col < probs.length; col++) {
                    if (probs[col] > probs[bestIdx]) {
                        secondIdx = bestIdx;
                        bestIdx = col;
                    } else if (probs[col] > probs[secondIdx]) {
                        secondIdx = col;
                    }
                }

                double confidence = probs[bestIdx] / expSum;
                double secondProb = probs[secondIdx] / expSum;
                double margin = confidence - secondProb;
                if (confidence < 0.7 || margin < 0.3) {
                    return null;
                }
                result.append(LABELS.charAt(bestIdx));
            }
            return result.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (scaled != null && scaled != raw) {
                scaled.recycle();
            }
            if (raw != null) {
                raw.recycle();
            }
        }
    }
}
