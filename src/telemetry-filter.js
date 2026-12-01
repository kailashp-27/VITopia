const OFFICIAL_REG_RE = /^2\d[A-Z]{2,5}\d{3,5}$/i;
const ANY_REG_RE = /^\d{2}[A-Z]{2,5}\d{3,5}$/i;
const PLACEHOLDER_NAMES = new Set(["student", "unknown", "unknown student"]);

/**
 * Returns true when regNo matches VIT's official format starting with '2'
 * (e.g. 24BRS1382, 25BCE0001, 26BAI0012).
 */
export function isOfficialRegNo(regNo) {
  if (typeof regNo !== "string") return false;
  return OFFICIAL_REG_RE.test(regNo.trim());
}

/**
 * Returns true when name is a real student name rather than a numeric ID,
 * placeholder string, or registration number.
 */
export function isRealStudentName(name, regNo = "") {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (trimmed.length < 2) return false;
  if (/^\d+$/.test(trimmed)) return false;
  if (!/[A-Za-z]{2,}/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_NAMES.has(lower)) return false;
  if (regNo && lower === regNo.trim().toLowerCase()) return false;
  if (ANY_REG_RE.test(trimmed)) return false;
  return true;
}

/**
 * Returns true only when both the student's real name and an official
 * registration number (starting with '2') are present.
 */
export function isValidStudentTelemetry(name, regNo) {
  return isOfficialRegNo(regNo) && isRealStudentName(name, regNo);
}
