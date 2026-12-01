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
      label: raw,
      tone: matched.tone,
      meaning: matched.meaning,
      contactFaculty: matched.status !== "Posted",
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
