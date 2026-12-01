import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTimetableBadges,
  serializeTimetableBadges,
  toggleTimetableBadge,
  getTimetableBadgeLayout,
} from "../src/timetable-badges.js";

test("normalizeTimetableBadges preserves legacy strings and canonical order", () => {
  assert.deepEqual(normalizeTimetableBadges(null), ["attendance"]);
  assert.deepEqual(normalizeTimetableBadges("venue"), ["venue"]);
  assert.deepEqual(normalizeTimetableBadges("none"), []);
  assert.deepEqual(normalizeTimetableBadges('["slot","attendance"]'), [
    "attendance",
    "slot",
  ]);
  assert.equal(
    serializeTimetableBadges(["slot", "venue", "attendance"]),
    '["attendance","venue","slot"]',
  );
});

test("toggleTimetableBadge and getTimetableBadgeLayout adapt for 0, 1, 2, and 3 selections", () => {
  let state = ["attendance"];
  state = toggleTimetableBadge(state, "venue");
  assert.deepEqual(state, ["attendance", "venue"]);
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: ["attendance", "venue"],
    count: 2,
    right: "attendance",
    sub: ["venue"],
  });

  state = toggleTimetableBadge(state, "slot");
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: ["attendance", "venue", "slot"],
    count: 3,
    right: "attendance",
    sub: ["venue", "slot"],
  });

  assert.deepEqual(getTimetableBadgeLayout(["venue", "slot"]), {
    active: ["venue", "slot"],
    count: 2,
    right: "slot",
    sub: ["venue"],
  });

  state = toggleTimetableBadge(state, "none");
  assert.deepEqual(state, []);
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: [],
    count: 0,
    right: null,
    sub: [],
  });
});
