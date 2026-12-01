export const TIMETABLE_BADGE_ORDER = ["attendance", "venue", "slot"];

/**
 * Normalizes stored timetable display preferences (legacy single string or
 * multi-select array/JSON) into a deduplicated ordered array of keys.
 */
export function normalizeTimetableBadges(value) {
  if (value === null || value === undefined || value === "") {
    return ["attendance"];
  }
  let rawList = [];
  if (Array.isArray(value)) {
    rawList = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return ["attendance"];
    if (trimmed === "none") return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) rawList = parsed;
      } catch {
        rawList = [trimmed];
      }
    } else if (trimmed.includes(",")) {
      rawList = trimmed.split(",").map((s) => s.trim());
    } else {
      rawList = [trimmed];
    }
  }
  const allowed = new Set(rawList.filter((id) => TIMETABLE_BADGE_ORDER.includes(id)));
  return TIMETABLE_BADGE_ORDER.filter((id) => allowed.has(id));
}

export function serializeTimetableBadges(badges) {
  return JSON.stringify(normalizeTimetableBadges(badges));
}

export function toggleTimetableBadge(current, id) {
  if (id === "none") return [];
  const normalized = normalizeTimetableBadges(current);
  const exists = normalized.includes(id);
  const next = exists
    ? normalized.filter((item) => item !== id)
    : [...normalized, id];
  return TIMETABLE_BADGE_ORDER.filter((item) => next.includes(item));
}

/**
 * Computes an adaptive card layout depending on whether 0, 1, 2, or 3
 * timetable card details are enabled.
 */
export function getTimetableBadgeLayout(value) {
  const active = normalizeTimetableBadges(value);
  if (active.length === 0) {
    return { active, count: 0, right: null, sub: [] };
  }
  if (active.length === 1) {
    return { active, count: 1, right: active[0], sub: [] };
  }
  if (active.length === 2) {
    const right = active.includes("attendance") ? "attendance" : active[1];
    const sub = active.filter((id) => id !== right);
    return { active, count: 2, right, sub };
  }
  return {
    active,
    count: 3,
    right: "attendance",
    sub: ["venue", "slot"],
  };
}
