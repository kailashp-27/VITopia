export const TIMETABLE_BADGE_ORDER = ["attendance", "venue", "type", "slot"];
export const DEFAULT_TIMETABLE_BADGES = ["attendance", "venue"];

/**
 * Normalizes stored timetable display preferences (legacy single string or
 * multi-select array/JSON) into a deduplicated ordered array of keys.
 */
export function normalizeTimetableBadges(value) {
  if (value === null || value === undefined || value === "") {
    return [...DEFAULT_TIMETABLE_BADGES];
  }
  let rawList = [];
  if (Array.isArray(value)) {
    rawList = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [...DEFAULT_TIMETABLE_BADGES];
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
 * Computes an adaptive card layout depending on which timetable details
 * (attendance, venue, class type pill, slot) are enabled.
 */
export function getTimetableBadgeLayout(value) {
  const active = normalizeTimetableBadges(value);
  const showVenue = active.includes("venue");
  const showType = active.includes("type");
  const rightTop = active.includes("attendance")
    ? "attendance"
    : active.includes("slot")
      ? "slot"
      : null;
  const sub = [];
  if (showVenue) sub.push("venue");
  if (active.includes("slot") && rightTop !== "slot") sub.push("slot");

  return {
    active,
    count: active.length,
    showVenue,
    showType,
    right: rightTop,
    rightBottom: showType ? "type" : null,
    sub,
  };
}
