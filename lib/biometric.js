import { load } from "cheerio";
import { AppError } from "./errors.js";
import { formatVtopBiometricDate } from "../src/biometric-utils.js";

const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
const heading = (value) =>
  clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CANDIDATE_BIOMETRIC_PAGES = [
  "academics/common/BiometricInfo",
  "academics/common/BiometricHistory",
  "academics/common/StudentBiometricHistory",
  "academics/common/StudentBiometricInfo",
  "academics/common/viewBiometricHistory",
];

function normalizeVtopPath(raw) {
  if (!raw || typeof raw !== "string") return null;
  let path = raw.trim().replace(/^https?:\/\/vtopcc\.vit\.ac\.in\/vtop\//i, "");
  path = path.replace(/^\/vtop\//i, "").replace(/^\/+/, "");
  if (
    !path ||
    /^javascript:|^mailto:|^https?:\/\//i.test(path) ||
    !/^[a-zA-Z0-9/_-]+$/.test(path)
  ) {
    return null;
  }
  return path;
}

export function biometricPagePath(html) {
  if (typeof html !== "string" || !html) return null;
  const $ = load(html);
  for (const el of $("a, button[data-url], button[onclick]").toArray()) {
    const node = $(el);
    const label = clean(node.text());
    const rawAttr =
      node.attr("data-url") ||
      node.attr("href") ||
      node.attr("onclick") ||
      "";
    if (!/biometric/i.test(label) && !/biometric/i.test(rawAttr)) continue;

    let candidate = node.attr("data-url") || node.attr("href") || "";
    if (!candidate) {
      const m = /['"]([a-zA-Z0-9/_-]*biometric[a-zA-Z0-9/_-]*)['"]/i.exec(
        rawAttr,
      );
      if (m) candidate = m[1];
    }
    const normalized = normalizeVtopPath(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export function extractBiometricSearch(html) {
  if (typeof html !== "string" || !html) return null;
  const $ = load(html);

  let action = null;
  const form = $("form")
    .toArray()
    .map((el) => $(el))
    .find((f) => /biometric|date/i.test(f.html() || ""));

  if (form) {
    action = normalizeVtopPath(form.attr("action") || "");
    if (!action) {
      const btn = form
        .find("button[onclick], button[data-url], input[onclick]")
        .first();
      const raw = btn.attr("data-url") || btn.attr("onclick") || "";
      const fnMatch =
        /(?:url\s*[:=]\s*|load\w*\s*\(|call\w*\s*\()\s*['"]([^'"]+)['"]/i.exec(
          raw,
        ) || /['"]([a-zA-Z0-9/_-]+)['"]/i.exec(raw);
      if (fnMatch) action = normalizeVtopPath(fnMatch[1]);
    }
  }

  if (!action) {
    const regex =
      /['"]([a-zA-Z0-9/_-]*(?:Biometric|biometric)[a-zA-Z0-9/_-]*)['"]/g;
    for (const match of html.matchAll(regex)) {
      const candidate = normalizeVtopPath(match[1]);
      if (
        candidate &&
        /search|view|get|history|fetch|process/i.test(candidate)
      ) {
        action = candidate;
        break;
      }
    }
  }

  let dateField = "date";
  const inputs = (form ? form.find("input") : $("input")).toArray();
  for (const el of inputs) {
    const name = $(el).attr("name") || $(el).attr("id") || "";
    const type = ($(el).attr("type") || "").toLowerCase();
    if (type === "hidden" || !name || /csrf|authorizedid/i.test(name)) continue;
    if (/date|punch|from/i.test(name) || /date/i.test($(el).attr("placeholder") || "")) {
      dateField = name;
      break;
    }
  }

  return action ? { action, dateField } : null;
}

export function parseBiometricHistory(html) {
  if (typeof html !== "string" || !html.trim()) {
    return { available: false, records: [] };
  }
  const $ = load(html);
  const bodyText = clean($("body").text() || $.root().text());

  for (const table of $("table").toArray()) {
    const rows = $(table).find("tr").toArray();
    for (let i = 0; i < rows.length; i++) {
      const headers = $(rows[i])
        .find("th,td")
        .toArray()
        .map((cell) => heading($(cell).text()));
      const venueIdx = headers.findIndex((h) =>
        /^(?:venue|room|classroom|location)$/.test(h),
      );
      const timeIdx = headers.findIndex((h) =>
        /^(?:punchtime|recordedtime|time|datetime|punchdatetime)$/.test(h),
      );
      const statusIdx = headers.findIndex((h) =>
        /^(?:status|biometricstatus|attendancestatus)$/.test(h),
      );
      if (venueIdx < 0 && timeIdx < 0) continue;
      const slIdx = headers.findIndex((h) => /^(?:slno|sno|serialno)$/.test(h));

      const records = [];
      for (const row of rows.slice(i + 1)) {
        const values = $(row)
          .find("td,th")
          .toArray()
          .map((cell) => clean($(cell).text()));
        if (!values.length) continue;
        const rowLine = values.join(" ");
        if (
          /no\s*(?:biometric\s*)?(?:records?|punches?|data)\s*(?:found|available)?/i.test(
            rowLine,
          )
        ) {
          return { available: true, records: [] };
        }
        const venue = venueIdx >= 0 ? values[venueIdx] || "" : "";
        const punchTime = timeIdx >= 0 ? values[timeIdx] || "" : "";
        const status = statusIdx >= 0 ? values[statusIdx] || "" : "";
        if (!venue && !punchTime && !status) continue;
        records.push({
          slNo: slIdx >= 0 && values[slIdx] ? values[slIdx] : String(records.length + 1),
          venue,
          punchTime,
          status,
        });
      }
      return { available: true, records };
    }
  }

  if (
    /no\s*(?:biometric\s*)?(?:records?|punches?|data)\s*(?:found|available)?|no data available/i.test(
      bodyText,
    )
  ) {
    return { available: true, records: [] };
  }

  return { available: false, records: [] };
}

export async function fetchBiometricHistory(client, dateInput) {
  const vtopDate = formatVtopBiometricDate(dateInput);
  if (!vtopDate) {
    throw new AppError("INVALID_DATE", "Choose a valid date to check biometric logs.");
  }

  const candidatePaths = [];
  try {
    const contentHtml = await client.authenticated("content");
    const discovered = biometricPagePath(contentHtml);
    if (discovered) candidatePaths.push(discovered);
  } catch (err) {
    if (err?.code === "SESSION_EXPIRED") throw err;
  }
  for (const fallback of CANDIDATE_BIOMETRIC_PAGES) {
    if (!candidatePaths.includes(fallback)) candidatePaths.push(fallback);
  }

  let pageHtml = null;
  let activePath = null;
  for (const path of candidatePaths) {
    try {
      const html = await client.authenticated(path, { verifyMenu: "true" });
      if (/biometric/i.test(html)) {
        pageHtml = html;
        activePath = path;
        break;
      }
    } catch (err) {
      if (err?.code === "SESSION_EXPIRED") throw err;
    }
  }

  if (!pageHtml) {
    return {
      available: false,
      notStartedYet: true,
      date: vtopDate,
      records: [],
      message:
        "Biometric Info is not active on VTOP yet. Once VTOP enables Academics → Biometric Info, punch records will appear here.",
    };
  }

  const searchMeta = extractBiometricSearch(pageHtml);
  if (searchMeta) {
    try {
      const resultHtml = await client.authenticated(searchMeta.action, {
        [searchMeta.dateField]: vtopDate,
        biometricDate: vtopDate,
        fromDate: vtopDate,
        toDate: vtopDate,
      });
      const parsed = parseBiometricHistory(resultHtml);
      if (parsed.available) {
        return {
          available: true,
          notStartedYet: false,
          date: vtopDate,
          sourcePath: searchMeta.action,
          records: parsed.records,
        };
      }
    } catch (err) {
      if (err?.code === "SESSION_EXPIRED") throw err;
    }
  }

  const inlineParsed = parseBiometricHistory(pageHtml);
  if (inlineParsed.available) {
    return {
      available: true,
      notStartedYet: false,
      date: vtopDate,
      sourcePath: activePath,
      records: inlineParsed.records,
    };
  }

  return {
    available: false,
    notStartedYet: true,
    date: vtopDate,
    sourcePath: activePath,
    records: [],
    message:
      "VTOP Biometric Info opened, but punch history is not active or returned an unrecognized format yet.",
  };
}
