import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TIMETABLE_BADGES,
  normalizeTimetableBadges,
  serializeTimetableBadges,
  toggleTimetableBadge,
  getTimetableBadgeLayout,
} from "../src/timetable-badges.js";
import { formatClock12 } from "../src/schedule.js";

test("normalizeTimetableBadges preserves legacy strings and canonical order", () => {
  assert.deepEqual(normalizeTimetableBadges(null), ["attendance", "venue"]);
  assert.deepEqual(DEFAULT_TIMETABLE_BADGES, ["attendance", "venue"]);
  assert.deepEqual(normalizeTimetableBadges("venue"), ["venue"]);
  assert.deepEqual(normalizeTimetableBadges("none"), []);
  assert.deepEqual(normalizeTimetableBadges('["slot","attendance","type"]'), [
    "attendance",
    "type",
    "slot",
  ]);
  assert.equal(
    serializeTimetableBadges(["slot", "venue", "attendance", "type"]),
    '["attendance","venue","type","slot"]',
  );
});

test("toggleTimetableBadge and getTimetableBadgeLayout adapt for 0 to 4 selections", () => {
  let state = ["attendance"];
  state = toggleTimetableBadge(state, "venue");
  assert.deepEqual(state, ["attendance", "venue"]);
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: ["attendance", "venue"],
    count: 2,
    showVenue: true,
    showType: false,
    right: "attendance",
    rightBottom: null,
    sub: ["venue"],
  });

  state = toggleTimetableBadge(state, "type");
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: ["attendance", "venue", "type"],
    count: 3,
    showVenue: true,
    showType: true,
    right: "attendance",
    rightBottom: "type",
    sub: ["venue"],
  });

  state = toggleTimetableBadge(state, "slot");
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: ["attendance", "venue", "type", "slot"],
    count: 4,
    showVenue: true,
    showType: true,
    right: "attendance",
    rightBottom: "type",
    sub: ["venue", "slot"],
  });

  assert.deepEqual(getTimetableBadgeLayout(["venue", "type", "slot"]), {
    active: ["venue", "type", "slot"],
    count: 3,
    showVenue: true,
    showType: true,
    right: "slot",
    rightBottom: "type",
    sub: ["venue"],
  });

  state = toggleTimetableBadge(state, "none");
  assert.deepEqual(state, []);
  assert.deepEqual(getTimetableBadgeLayout(state), {
    active: [],
    count: 0,
    showVenue: false,
    showType: false,
    right: null,
    rightBottom: null,
    sub: [],
  });
});

test("formatClock12 formats 24h class timings into compact 12-hour clock", () => {
  assert.equal(formatClock12("08:00"), "8:00 AM");
  assert.equal(formatClock12("08:55"), "8:55 AM");
  assert.equal(formatClock12("12:35"), "12:35 PM");
  assert.equal(formatClock12("14:00"), "2:00 PM");
  assert.equal(formatClock12("18:35"), "6:35 PM");
});
