// Fixed-layout VTOP image classifier adapted from the MIT-licensed project
// levyashvin/VTOP-Captcha-Solver. See vendor/VTOP-SOLVER-LICENSE.txt.
export const LABELS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function softmaxTopTwo(scores) {
  const highest = Math.max(...scores);
  const exp = scores.map((score) => Math.exp(score - highest));
  const sum = exp.reduce((a, b) => a + b, 0);
  const ranked = exp
    .map((value, index) => ({ value: value / sum, index }))
    .sort((a, b) => b.value - a.value);
  return {
    text: LABELS[ranked[0].index],
    confidence: ranked[0].value,
    margin: ranked[0].value - ranked[1].value,
  };
}

export function predictGlyph(input, model) {
  if (
    input.length !== 528 ||
    model.weights.length !== 528 ||
    model.biases.length !== LABELS.length
  )
    throw new Error("Unsupported captcha model");
  const scores = [...model.biases];
  for (let row = 0; row < input.length; row++)
    for (let col = 0; col < scores.length; col++)
      scores[col] += input[row] * model.weights[row][col];
  return softmaxTopTwo(scores);
}

function convReluPool(input, inC, H, W, layer) {
  const outC = layer.out;
  const w = layer.weights;
  const b = layer.biases;
  const H2 = Math.floor(H / 2);
  const W2 = Math.floor(W / 2);
  const convOut = new Float32Array(H * W);
  const pooled = new Float32Array(outC * H2 * W2);

  for (let o = 0; o < outC; o++) {
    convOut.fill(b[o]);
    const oBase = o * inC * 9;
    for (let ic = 0; ic < inC; ic++) {
      const inBase = ic * H * W;
      const wBase = oBase + ic * 9;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          let sum = 0;
          for (let ky = 0; ky < 3; ky++) {
            const iy = y + ky - 1;
            if (iy < 0 || iy >= H) continue;
            const rowOffset = inBase + iy * W;
            const kRow = wBase + ky * 3;
            for (let kx = 0; kx < 3; kx++) {
              const ix = x + kx - 1;
              if (ix < 0 || ix >= W) continue;
              sum += input[rowOffset + ix] * w[kRow + kx];
            }
          }
          convOut[y * W + x] += sum;
        }
      }
    }

    const pBase = o * H2 * W2;
    for (let py = 0; py < H2; py++) {
      const y0 = py * 2;
      const y1 = y0 + 1;
      for (let px = 0; px < W2; px++) {
        const x0 = px * 2;
        const x1 = x0 + 1;
        const a = Math.max(0, convOut[y0 * W + x0]);
        const b0 = Math.max(0, convOut[y0 * W + x1]);
        const c = Math.max(0, convOut[y1 * W + x0]);
        const d = Math.max(0, convOut[y1 * W + x1]);
        pooled[pBase + py * W2 + px] = Math.max(a, b0, c, d);
      }
    }
  }
  return pooled;
}

export function predictCnnGlyph(patch, cnn) {
  if (patch.length !== 528 || !cnn?.conv1 || !cnn?.conv2 || !cnn?.conv3 || !cnn?.fc)
    throw new Error("Unsupported CNN captcha model");
  const h1 = convReluPool(patch, cnn.conv1.in, 22, 24, cnn.conv1);
  const h2 = convReluPool(h1, cnn.conv2.in, 11, 12, cnn.conv2);
  const h3 = convReluPool(h2, cnn.conv3.in, 5, 6, cnn.conv3);
  const { in: fcIn, out: fcOut, weights: fcW, biases: fcB } = cnn.fc;
  if (h3.length !== fcIn || fcOut !== LABELS.length)
    throw new Error("Unsupported CNN classifier dimensions");
  const scores = new Array(fcOut);
  for (let o = 0; o < fcOut; o++) {
    let acc = fcB[o];
    const base = o * fcIn;
    for (let i = 0; i < fcIn; i++) acc += h3[i] * fcW[base + i];
    scores[o] = acc;
  }
  return softmaxTopTwo(scores);
}

function percentile(sorted, q) {
  const pos = (q / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function decodePixels(rgba, model) {
  if (rgba.length !== 200 * 40 * 4)
    throw new Error("Unsupported captcha dimensions");
  const useCnn = Boolean(model?.cnn?.conv1);
  const signal = new Float32Array(200 * 40);
  let ink = 0;
  for (let i = 0; i < signal.length; i++) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2];
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b);
    const sat = max ? ((max - min) * 255) / max : 0;
    if (useCnn) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const dark = Math.max(0, Math.min(255, 255 - lum));
      const comb = Math.max(sat * 0.85, dark * 1.15);
      signal[i] = comb;
      if (sat > 100 || dark > 90) ink++;
    } else {
      const satRound = Math.round(sat);
      signal[i] = satRound;
      if (satRound > 100) ink++;
    }
  }
  if (ink < 60) return null;
  const glyphs = [];
  const patch = new Float32Array(528);
  for (let i = 0; i < 6; i++) {
    const left = (i + 1) * 25 + 2,
      top = 8 + 5 * (i % 2);
    let idx = 0;
    for (let y = top; y < top + 22; y++)
      for (let x = left; x < left + 24; x++) patch[idx++] = signal[y * 200 + x];
    if (useCnn) {
      const sorted = Float32Array.from(patch).sort((a, b) => a - b);
      const bg = percentile(sorted, 25);
      const fg = Math.max(bg + 24, percentile(sorted, 96));
      const scale = fg - bg;
      const norm = new Float32Array(528);
      for (let k = 0; k < 528; k++) {
        const v = (patch[k] - bg) / scale;
        norm[k] = v <= 0 ? 0 : v >= 1 ? 1 : v;
      }
      glyphs.push(predictCnnGlyph(norm, model.cnn));
    } else {
      let sum = 0;
      for (let k = 0; k < 528; k++) sum += patch[k];
      const mean = sum / 528;
      const bin = new Array(528);
      for (let k = 0; k < 528; k++) bin[k] = patch[k] > mean ? 1 : 0;
      glyphs.push(predictGlyph(bin, model));
    }
  }
  return {
    text: glyphs.map((g) => g.text).join(""),
    confidence: Math.min(...glyphs.map((g) => g.confidence)),
    margin: Math.min(...glyphs.map((g) => g.margin)),
    reliable: glyphs.every((g) => g.confidence >= 0.7 && g.margin >= 0.3),
    borderline: glyphs.every((g) => g.confidence >= 0.55 && g.margin >= 0.15),
  };
}
export async function readCaptcha(
  source,
  { signal, onProgress = () => {} } = {},
) {
  if (!/^data:image\/(png|jpe?g);base64,[a-zA-Z0-9+/=]+$/.test(source))
    throw new Error("Unsupported captcha image");
  signal?.throwIfAborted();
  onProgress("Reading VTOP verification…");
  const [{ default: model }, image] = await Promise.all([
    import("./vendor/vtop-model.json"),
    (async () => {
      const img = new Image();
      img.src = source;
      await img.decode();
      return img;
    })(),
  ]);
  signal?.throwIfAborted();
  if (Math.abs(image.naturalWidth / image.naturalHeight - 5) > 0.2) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 40;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, 200, 40);
  return decodePixels(context.getImageData(0, 0, 200, 40).data, model);
}
