import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { predictGlyph, decodePixels } from "../src/captcha-reader.js";
const model = JSON.parse(
  readFileSync(new URL("../src/vendor/vtop-model.json", import.meta.url)),
);
test("VTOP model dimensions match the six fixed-layout glyph windows", () => {
  assert.equal(model.weights.length, 528);
  assert.ok(
    model.weights.every(
      (row) => row.length === 32 && row.every(Number.isFinite),
    ),
  );
  assert.equal(model.biases.length, 32);
});
test("blank or wrong-sized images do not produce an automatic answer", () => {
  assert.equal(
    decodePixels(new Uint8Array(200 * 40 * 4).fill(255), model),
    null,
  );
  assert.throws(() => decodePixels(new Uint8Array(10), model));
});
test("classifier softmax stays finite with large scores", () => {
  const fixture = {
    weights: Array.from({ length: 528 }, () => Array(32).fill(0)),
    biases: Array.from({ length: 32 }, (_, i) => (i === 3 ? 1000 : -1000)),
  };
  assert.deepEqual(predictGlyph(Array(528).fill(0), fixture), {
    text: "D",
    confidence: 1,
    margin: 1,
  });
});
test("VTOP v2 CompactCNN weights and dark-stroke preprocessing behave accurately", () => {
  assert.equal(model.version, 2);
  assert.equal(model.cnn.conv1.in, 1);
  assert.equal(model.cnn.conv1.out, 16);
  assert.equal(model.cnn.conv2.out, 32);
  assert.equal(model.cnn.conv3.out, 48);
  assert.equal(model.cnn.fc.in, 288);
  assert.equal(model.cnn.fc.out, 32);
  assert.equal(model.cnn.fc.weights.length, 288 * 32);

  // Dark gray neutral strokes (0 saturation) must still count as ink for CNN preprocessing.
  const darkRgba = new Uint8Array(200 * 40 * 4).fill(255);
  for (let y = 10; y < 30; y++) {
    for (let x = 28; x < 34; x++) {
      const idx = (y * 200 + x) * 4;
      darkRgba[idx] = 15;
      darkRgba[idx + 1] = 15;
      darkRgba[idx + 2] = 15;
    }
  }
  const res = decodePixels(darkRgba, model);
  assert.ok(res && typeof res.text === "string" && res.text.length === 6);
  assert.equal(typeof res.borderline, "boolean");
  assert.equal(typeof res.reliable, "boolean");
  assert.ok(Number.isFinite(res.confidence) && Number.isFinite(res.margin));
});
