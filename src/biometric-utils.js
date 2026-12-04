import { shiftDate } from "./schedule.js";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export const BIOMETRIC_STATUS_GUIDE = [
  {
    status: "Posted",
    tone: "good",
    meaning:
      "Your face-biometric punch was matched and posted to your class attendance.",
  },
  {
    status: "Not Punched within first 15 minutes of the class",
    label: "Delayed Punch",
    tone: "warning",
    meaning: "Not punched within first 15 minutes of the class.",
  },
  {
    status: "Student Multiple Punch",
    tone: "warning",
    meaning:
      "More than one punch was recorded for the same class; only the valid punch is considered.",
  },
  {
    status: "Punched outside Attendance Hours",
    tone: "warning",
    meaning:
      "The punch was made outside the allowed attendance window for the class.",
  },
  {
    status: "Student Punched Before Faculty Punched",
    label: "Early Punch",
    tone: "danger",
    meaning:
      "You punched before the faculty member handling the class punched in, so the punch could not be matched to a class session.",
  },
  {
    status: "Student Status Mismatch",
    tone: "danger",
    meaning:
      "Your punch details did not match the class or student record expected for that slot.",
  },
  {
    status: "Student Not Enrolled",
    tone: "danger",
    meaning:
      "Your face is not enrolled in the biometric system, or you are not registered for the class held at that venue and time.",
  },
];

export function biometricStatusInfo(statusText) {
  const raw = String(statusText || "").replace(/\s+/g, " ").trim();
  const normalized = raw.toLowerCase();
  if (!normalized) {
    return {
      label: "Pending",
      tone: "neutral",
      meaning: "Punch recorded; biometric attendance status has not updated yet.",
      contactFaculty: false,
    };
  }
  const matched = BIOMETRIC_STATUS_GUIDE.find(
    (entry) =>
      entry.status.toLowerCase() === normalized ||
      normalized.includes(entry.status.toLowerCase()),
  );
  if (matched) {
    return {
      label: matched.label || raw,
      tone: matched.tone,
      meaning: matched.meaning,
      contactFaculty:
        matched.status !== "Posted" &&
        matched.status !== "Not Punched within first 15 minutes of the class",
    };
  }
  return {
    label: raw,
    tone: "warning",
    meaning:
      "If a status other than Posted appears for a class you attended, contact your course faculty.",
    contactFaculty: true,
  };
}

export function formatVtopBiometricDate(dateStr) {
  const value = String(dateStr || "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) {
    const month = MONTHS[Number(iso[2]) - 1];
    if (!month) return null;
    return `${iso[3]}-${month}-${iso[1]}`;
  }
  const vtopWord = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value);
  if (vtopWord) {
    const idx = MONTHS.findIndex(
      (m) => m.toLowerCase() === vtopWord[2].toLowerCase(),
    );
    if (idx < 0) return null;
    return `${vtopWord[1]}-${MONTHS[idx]}-${vtopWord[3]}`;
  }
  const dmyNum = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(value);
  if (dmyNum) {
    const month = MONTHS[Number(dmyNum[2]) - 1];
    if (!month) return null;
    return `${dmyNum[1]}-${month}-${dmyNum[3]}`;
  }
  return null;
}

export function buildBiometricWindowDays(today, count = 7) {
  const days = [];
  for (let offset = -(count - 1); offset <= 0; offset++) {
    const iso = shiftDate(today, offset);
    const dt = new Date(`${iso}T12:00:00Z`);
    const weekday = dt.toLocaleDateString("en-IN", {
      weekday: "short",
      timeZone: "Asia/Kolkata",
    });
    days.push({
      iso,
      dayNum: Number(iso.slice(-2)),
      weekday: offset === 0 ? "Today" : weekday.slice(0, 3),
    });
  }
  return days;
}

export function formatRelativeSyncTime(timestamp, nowMs = Date.now()) {
  if (!timestamp) return "";
  const ts = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "Synced just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `Synced ${diffDays}d ago`;
}
