package com.kailash.vtopia;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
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

    private static final class ConvLayer {
        final int inC;
        final int outC;
        final float[] weights;
        final float[] biases;

        ConvLayer(int inC, int outC, float[] weights, float[] biases) {
            this.inC = inC;
            this.outC = outC;
            this.weights = weights;
            this.biases = biases;
        }
    }

    private static final class CnnModel {
        final ConvLayer conv1;
        final ConvLayer conv2;
        final ConvLayer conv3;
        final int fcIn;
        final int fcOut;
        final float[] fcWeights;
        final float[] fcBiases;

        CnnModel(
            ConvLayer conv1,
            ConvLayer conv2,
            ConvLayer conv3,
            int fcIn,
            int fcOut,
            float[] fcWeights,
            float[] fcBiases
        ) {
            this.conv1 = conv1;
            this.conv2 = conv2;
            this.conv3 = conv3;
            this.fcIn = fcIn;
            this.fcOut = fcOut;
            this.fcWeights = fcWeights;
            this.fcBiases = fcBiases;
        }
    }

    private static volatile double[][] cachedWeights = null;
    private static volatile double[] cachedBiases = null;
    private static volatile CnnModel cachedCnn = null;

    private BackgroundCaptchaSolver() {}

    private static float[] toFloatArray(JSONArray arr) throws Exception {
        float[] out = new float[arr.length()];
        for (int i = 0; i < arr.length(); i++) {
            out[i] = (float) arr.getDouble(i);
        }
        return out;
    }

    private static ConvLayer parseConv(JSONObject obj) throws Exception {
        return new ConvLayer(
            obj.getInt("in"),
            obj.getInt("out"),
            toFloatArray(obj.getJSONArray("weights")),
            toFloatArray(obj.getJSONArray("biases"))
        );
    }

    private static synchronized boolean ensureModelLoaded(Context context) {
        if (cachedCnn != null || (cachedWeights != null && cachedBiases != null)) return true;
        try (InputStream is = context.getResources().openRawResource(R.raw.vtop_model)) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int len;
            while ((len = is.read(buf)) != -1) {
                baos.write(buf, 0, len);
            }
            JSONObject model = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
            JSONObject cnnObj = model.optJSONObject("cnn");
            if (cnnObj != null) {
                ConvLayer conv1 = parseConv(cnnObj.getJSONObject("conv1"));
                ConvLayer conv2 = parseConv(cnnObj.getJSONObject("conv2"));
                ConvLayer conv3 = parseConv(cnnObj.getJSONObject("conv3"));
                JSONObject fcObj = cnnObj.getJSONObject("fc");
                int fcIn = fcObj.getInt("in");
                int fcOut = fcObj.getInt("out");
                if (fcOut == LABELS.length()) {
                    cachedCnn = new CnnModel(
                        conv1,
                        conv2,
                        conv3,
                        fcIn,
                        fcOut,
                        toFloatArray(fcObj.getJSONArray("weights")),
                        toFloatArray(fcObj.getJSONArray("biases"))
                    );
                    return true;
                }
            }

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

    private static float[] convReluPool(float[] input, int H, int W, ConvLayer layer) {
        int inC = layer.inC;
        int outC = layer.outC;
        float[] w = layer.weights;
        float[] b = layer.biases;
        int H2 = H / 2;
        int W2 = W / 2;
        float[] convOut = new float[H * W];
        float[] pooled = new float[outC * H2 * W2];

        for (int o = 0; o < outC; o++) {
            Arrays.fill(convOut, b[o]);
            int oBase = o * inC * 9;
            for (int ic = 0; ic < inC; ic++) {
                int inBase = ic * H * W;
                int wBase = oBase + ic * 9;
                for (int y = 0; y < H; y++) {
                    for (int x = 0; x < W; x++) {
                        float sum = 0f;
                        for (int ky = 0; ky < 3; ky++) {
                            int iy = y + ky - 1;
                            if (iy < 0 || iy >= H) continue;
                            int rowOffset = inBase + iy * W;
                            int kRow = wBase + ky * 3;
                            for (int kx = 0; kx < 3; kx++) {
                                int ix = x + kx - 1;
                                if (ix < 0 || ix >= W) continue;
                                sum += input[rowOffset + ix] * w[kRow + kx];
                            }
                        }
                        convOut[y * W + x] += sum;
                    }
                }
            }

            int pBase = o * H2 * W2;
            for (int py = 0; py < H2; py++) {
                int y0 = py * 2;
                int y1 = y0 + 1;
                for (int px = 0; px < W2; px++) {
                    int x0 = px * 2;
                    int x1 = x0 + 1;
                    float v00 = Math.max(0f, convOut[y0 * W + x0]);
                    float v01 = Math.max(0f, convOut[y0 * W + x1]);
                    float v10 = Math.max(0f, convOut[y1 * W + x0]);
                    float v11 = Math.max(0f, convOut[y1 * W + x1]);
                    pooled[pBase + py * W2 + px] = Math.max(Math.max(v00, v01), Math.max(v10, v11));
                }
            }
        }
        return pooled;
    }

    private static float percentile(float[] sorted, double q) {
        double pos = (q / 100.0) * (sorted.length - 1);
        int lo = (int) Math.floor(pos);
        int hi = Math.min(sorted.length - 1, lo + 1);
        float frac = (float) (pos - lo);
        return sorted[lo] * (1f - frac) + sorted[hi] * frac;
    }

    /**
     * Attempts to decode and solve the 6-character VTOP captcha. Returns null when uncertain.
     */
    public static String solve(Context context, String dataUrl) {
        return solve(context, dataUrl, false);
    }

    /**
     * Attempts to decode and solve the 6-character VTOP captcha, optionally allowing borderline confidence.
     */
    public static String solve(Context context, String dataUrl, boolean allowBorderline) {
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

            boolean useCnn = cachedCnn != null;
            float[] signal = new float[200 * 40];
            int ink = 0;
            for (int i = 0; i < pixels.length; i++) {
                int px = pixels[i];
                int r = Color.red(px);
                int g = Color.green(px);
                int b = Color.blue(px);
                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                float sat = max > 0 ? ((max - min) * 255f) / max : 0f;
                if (useCnn) {
                    float lum = 0.299f * r + 0.587f * g + 0.114f * b;
                    float dark = Math.max(0f, Math.min(255f, 255f - lum));
                    signal[i] = Math.max(sat * 0.85f, dark * 1.15f);
                    if (sat > 100f || dark > 90f) ink++;
                } else {
                    int satRound = Math.round(sat);
                    signal[i] = satRound;
                    if (satRound > 100) ink++;
                }
            }
            if (ink < 60) return null;

            double minConf = allowBorderline ? 0.55 : 0.7;
            double minMargin = allowBorderline ? 0.15 : 0.3;

            StringBuilder result = new StringBuilder(6);
            float[] patch = new float[528];
            float[] sorted = new float[528];
            float[] norm = new float[528];
            int[] binary = new int[528];

            for (int i = 0; i < 6; i++) {
                int left = (i + 1) * 25 + 2;
                int top = 8 + 5 * (i % 2);
                int idx = 0;
                double sum = 0.0;
                for (int y = top; y < top + 22; y++) {
                    for (int x = left; x < left + 24; x++) {
                        float val = signal[y * 200 + x];
                        patch[idx++] = val;
                        sum += val;
                    }
                }

                double[] scores = new double[LABELS.length()];
                if (useCnn) {
                    System.arraycopy(patch, 0, sorted, 0, 528);
                    Arrays.sort(sorted);
                    float bg = percentile(sorted, 25.0);
                    float fg = Math.max(bg + 24f, percentile(sorted, 96.0));
                    float scale = fg - bg;
                    for (int k = 0; k < 528; k++) {
                        float v = (patch[k] - bg) / scale;
                        norm[k] = v <= 0f ? 0f : (v >= 1f ? 1f : v);
                    }
                    CnnModel cnn = cachedCnn;
                    float[] h1 = convReluPool(norm, 22, 24, cnn.conv1);
                    float[] h2 = convReluPool(h1, 11, 12, cnn.conv2);
                    float[] h3 = convReluPool(h2, 5, 6, cnn.conv3);
                    for (int o = 0; o < cnn.fcOut; o++) {
                        double acc = cnn.fcBiases[o];
                        int base = o * cnn.fcIn;
                        for (int k = 0; k < cnn.fcIn; k++) {
                            acc += h3[k] * cnn.fcWeights[base + k];
                        }
                        scores[o] = acc;
                    }
                } else {
                    double mean = sum / 528.0;
                    for (int k = 0; k < 528; k++) {
                        binary[k] = patch[k] > mean ? 1 : 0;
                    }
                    double[][] weights = cachedWeights;
                    double[] biases = cachedBiases;
                    System.arraycopy(biases, 0, scores, 0, scores.length);
                    for (int row = 0; row < 528; row++) {
                        if (binary[row] == 0) continue;
                        double[] wRow = weights[row];
                        for (int col = 0; col < scores.length; col++) {
                            scores[col] += wRow[col];
                        }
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
                if (confidence < minConf || margin < minMargin) {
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
