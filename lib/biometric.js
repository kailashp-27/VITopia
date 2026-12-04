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

function isValidBiometricPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    path.length <= 160 &&
    /^[a-zA-Z0-9/_-]+$/.test(path) &&
    !/^https?:/i.test(path)
  );
}

async function resolveBiometricEndpoint(client, cachedSearchMeta = null) {
  if (
    cachedSearchMeta?.action &&
    isValidBiometricPath(cachedSearchMeta.action) &&
    typeof cachedSearchMeta.dateField === "string" &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(cachedSearchMeta.dateField)
  ) {
    return {
      activePath: cachedSearchMeta.pagePath || null,
      pageHtml: null,
      searchMeta: {
        action: cachedSearchMeta.action,
        dateField: cachedSearchMeta.dateField,
        extraFields:
          cachedSearchMeta.extraFields &&
          typeof cachedSearchMeta.extraFields === "object"
            ? cachedSearchMeta.extraFields
            : {},
        altDateFields: Array.isArray(cachedSearchMeta.altDateFields)
          ? cachedSearchMeta.altDateFields
          : [],
        altActions: [],
      },
    };
  }

  // Try the primary confirmed VTOP path first to avoid downloading the 150KB content menu on every load.
  const tried = new Set();
  const tryPagePath = async (path) => {
    if (!path || tried.has(path)) return null;
    tried.add(path);
    try {
      const html = await client.authenticated(path, {
        verifyMenu: "true",
        nocache: String(Date.now()),
      });
      if (/biometric/i.test(html)) {
        return {
          activePath: path,
          pageHtml: html,
          searchMeta: extractBiometricSearchCandidates(html, path),
        };
      }
    } catch (err) {
      if (err?.code === "SESSION_EXPIRED") throw err;
    }
    return null;
  };

  const primary = await tryPagePath(CANDIDATE_BIOMETRIC_PAGES[0]);
  if (primary) return primary;

  try {
    const contentHtml = await client.authenticated("content");
    const discovered = biometricPagePath(contentHtml);
    if (discovered) {
      const hit = await tryPagePath(discovered);
      if (hit) return hit;
    }
  } catch (err) {
    if (err?.code === "SESSION_EXPIRED") throw err;
  }

  for (const fallback of CANDIDATE_BIOMETRIC_PAGES.slice(1)) {
    const hit = await tryPagePath(fallback);
    if (hit) return hit;
  }
  return { activePath: null, pageHtml: null, searchMeta: null };
}

function buildSearchPayload(searchMeta, vtopDate) {
  const payload = {
    ...(searchMeta?.extraFields || {}),
    biometricDate: vtopDate,
    fromDate: vtopDate,
    toDate: vtopDate,
    date: vtopDate,
    punchDate: vtopDate,
    searchDate: vtopDate,
  };
  for (const field of searchMeta?.altDateFields || []) {
    if (field && /^[a-zA-Z0-9_-]{1,64}$/.test(field)) {
      payload[field] = vtopDate;
    }
  }
  if (searchMeta?.dateField) {
    payload[searchMeta.dateField] = vtopDate;
  }
  return payload;
}

async function queryBiometricDate(
  client,
  resolved,
  isoOrVtopDate,
  { probeAlternatives = false, allowInline = true } = {},
) {
  const vtopDate = formatVtopBiometricDate(isoOrVtopDate);
  if (!vtopDate) {
    throw new AppError("INVALID_DATE", "Choose a valid date to check biometric logs.");
  }

  const primaryAction = resolved.searchMeta?.action || null;
  const actionsToTry = [];
  if (primaryAction) actionsToTry.push(primaryAction);
  if (probeAlternatives) {
    for (const alt of resolved.searchMeta?.altActions || []) {
      if (alt && !actionsToTry.includes(alt)) actionsToTry.push(alt);
    }
    const defaults = [
      "academics/common/searchBiometricInfo",
      "academics/common/searchBiometricHistory",
      "searchBiometricHistory",
      "processViewBiometricInfo",
      "academics/common/BiometricHistory",
    ];
    for (const d of defaults) {
      if (!actionsToTry.includes(d) && d !== resolved.activePath) {
        actionsToTry.push(d);
      }
    }
  }

  let lastErrorMsg = "";
  const dateField = resolved.searchMeta?.dateField || "date";
  for (const action of actionsToTry) {
    try {
      const resultHtml = await client.authenticated(
        action,
        buildSearchPayload(resolved.searchMeta, vtopDate),
      );
      const parsed = parseBiometricHistory(resultHtml);
      if (parsed.available) {
        return {
          available: true,
          notStartedYet: false,
          date: vtopDate,
          pagePath: resolved.activePath,
          sourcePath: action,
          dateField,
          records: parsed.records,
        };
      }
    } catch (err) {
      if (err?.code === "SESSION_EXPIRED") throw err;
      lastErrorMsg = err?.message || "";
      if (/too many requests|429/i.test(lastErrorMsg)) break;
    }
  }

  if (allowInline && resolved.pageHtml) {
    const inlineParsed = parseBiometricHistory(resolved.pageHtml);
    if (inlineParsed.available) {
      const dateMatched =
        inlineParsed.records.length === 0 ||
        inlineParsed.records.some((r) =>
          (r.punchTime || "").toLowerCase().includes(vtopDate.toLowerCase()),
        );
      if (dateMatched) {
        return {
          available: true,
          notStartedYet: false,
          date: vtopDate,
          pagePath: resolved.activePath,
          sourcePath: resolved.activePath,
          records: inlineParsed.records,
        };
      }
    }
  }

  return {
    available: false,
    notStartedYet: !lastErrorMsg,
    date: vtopDate,
    pagePath: resolved.activePath,
    sourcePath: resolved.searchMeta?.action || resolved.activePath,
    records: [],
    message:
      lastErrorMsg ||
      "VTOP Biometric Info opened, but punch history is not active or returned an unrecognized format yet.",
  };
}

export async function fetchBiometricHistory(
  client,
  dateInput,
  cachedSearchMeta = null,
) {
  const vtopDate = formatVtopBiometricDate(dateInput);
  if (!vtopDate) {
    throw new AppError("INVALID_DATE", "Choose a valid date to check biometric logs.");
  }

  const resolved = await resolveBiometricEndpoint(client, cachedSearchMeta);
  if (!resolved.activePath && !resolved.searchMeta) {
    return {
      available: false,
      notStartedYet: true,
      date: vtopDate,
      records: [],
      message:
        "Biometric Info is not active on VTOP yet. Once VTOP enables Academics → Biometric Info, punch records will appear here.",
    };
  }

  return queryBiometricDate(client, resolved, dateInput, {
    probeAlternatives: !cachedSearchMeta?.action,
    allowInline: true,
  });
}

export async function fetchBiometricRange(
  client,
  dateInputs = [],
  cachedSearchMeta = null,
) {
  const uniqueDates = [...new Set((Array.isArray(dateInputs) ? dateInputs : []).slice(0, 7))];
  if (!uniqueDates.length) {
    throw new AppError("INVALID_DATE", "Provide at least one date to check biometric logs.");
  }
  const normalized = uniqueDates.map((d) => {
    const formatted = formatVtopBiometricDate(d);
    if (!formatted) {
      throw new AppError("INVALID_DATE", "Choose a valid date to check biometric logs.");
    }
    return { raw: String(d).trim(), vtopDate: formatted };
  });

  const resolved = await resolveBiometricEndpoint(client, cachedSearchMeta);
  if (!resolved.activePath && !resolved.searchMeta) {
    return {
      available: false,
      notStartedYet: true,
      days: {},
      message:
        "Biometric Info is not active on VTOP yet. Once VTOP enables Academics → Biometric Info, punch records will appear here.",
    };
  }

  // Probe the newest date first so we confirm the working search action before querying earlier dates.
  const days = {};
  const probeTarget = normalized[normalized.length - 1];
  const probeRes = await queryBiometricDate(client, resolved, probeTarget.raw, {
    probeAlternatives: !cachedSearchMeta?.action,
    allowInline: normalized.length === 1,
  });
  days[probeTarget.raw] = probeRes;

  let effectiveResolved = resolved;
  if (probeRes.available && probeRes.sourcePath) {
    effectiveResolved = {
      ...resolved,
      searchMeta: {
        ...(resolved.searchMeta || {}),
        action: probeRes.sourcePath,
        dateField: probeRes.dateField || resolved.searchMeta?.dateField || "date",
        altActions: [],
      },
    };
  }

  const remaining = normalized.slice(0, -1);
  if (remaining.length && (probeRes.available || effectiveResolved.searchMeta?.action)) {
    if (probeRes.available) {
      for (let i = 0; i < remaining.length; i += 3) {
        const batch = await Promise.all(
          remaining.slice(i, i + 3).map(async ({ raw }) => {
            const res = await queryBiometricDate(client, effectiveResolved, raw, {
              probeAlternatives: false,
              allowInline: false,
            });
            return { raw, res };
          }),
        );
        for (const { raw, res } of batch) {
          days[raw] = res;
        }
      }
    } else {
      for (const { raw, vtopDate } of remaining) {
        days[raw] = {
          ...probeRes,
          date: vtopDate,
          records: [],
        };
      }
    }
  }

  const firstOk = Object.values(days).find((d) => d.available);
  const firstMsg = Object.values(days).find((d) => d.message)?.message;
  const resolvedSource =
    probeRes.sourcePath ||
    effectiveResolved.searchMeta?.action ||
    effectiveResolved.activePath;
  const resolvedField =
    probeRes.dateField || effectiveResolved.searchMeta?.dateField || null;
  return {
    available: Boolean(firstOk),
    notStartedYet: !firstOk,
    pagePath: effectiveResolved.activePath,
    sourcePath: resolvedSource,
    dateField: resolvedField,
    ...(firstOk && resolvedSource && resolvedField
      ? {
          searchMeta: {
            action: resolvedSource,
            dateField: resolvedField,
            pagePath: effectiveResolved.activePath || null,
            extraFields: effectiveResolved.searchMeta?.extraFields || {},
            altDateFields: effectiveResolved.searchMeta?.altDateFields || [],
          },
        }
      : {}),
    ...(firstOk ? {} : firstMsg ? { message: firstMsg } : {}),
    days,
  };
}

function normalizeVtopPath(raw) {
  if (!raw || typeof raw !== "string") return null;
  let path = raw.trim().replace(/^https?:\/\/vtopcc\.vit\.ac\.in\/vtop\//i, "");
  path = path.replace(/^\/vtop\//i, "").replace(/^\/+/, "");
  if (
    !path ||
    path === "#" ||
    /^javascript:|^mailto:|^https?:\/\//i.test(path) ||
    /\.(?:js|css|png|jpg|jpeg|svg|gif|ico|woff2?|ttf|map)$/i.test(path) ||
    /^(?:logout|login|home|content)$/i.test(path) ||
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

    let candidate = normalizeVtopPath(node.attr("data-url") || "");
    if (!candidate) {
      candidate = normalizeVtopPath(node.attr("href") || "");
    }
    if (!candidate) {
      const onclick = node.attr("onclick") || "";
      const m =
        /['"]([a-zA-Z0-9/_-]*biometric[a-zA-Z0-9/_-]*)['"]/i.exec(onclick) ||
        /(?:ajax\w*\s*\(|load\w*\s*\(|call\w*\s*\()\s*['"]([^'"]+)['"]/i.exec(onclick);
      if (m) candidate = normalizeVtopPath(m[1]);
    }
    if (candidate) return candidate;
  }
  return null;
}

function extractBiometricSearchCandidates(html, currentPagePath = "") {
  if (typeof html !== "string" || !html) return null;
  const $ = load(html);
  const candidates = [];
  const addCandidate = (raw) => {
    const normalized = normalizeVtopPath(raw);
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  const form = $("form")
    .toArray()
    .map((el) => $(el))
    .find((f) => /biometric|date/i.test(f.html() || ""));

  if (form) {
    addCandidate(form.attr("action") || "");
    addCandidate(form.attr("data-url") || "");
    for (const el of form.find("button[onclick], button[data-url], input[onclick]").toArray()) {
      const btn = $(el);
      addCandidate(btn.attr("data-url") || "");
      const onclick = btn.attr("onclick") || "";
      const fnMatch =
        /(?:url\s*[:=]\s*|ajax\w*\s*\(|load\w*\s*\(|call\w*\s*\()\s*['"]([^'"]+)['"]/i.exec(
          onclick,
        ) || /['"]([a-zA-Z0-9/_-]+)['"]/i.exec(onclick);
      if (fnMatch) addCandidate(fnMatch[1]);
    }
  }

  for (const el of $("button[onclick], button[data-url], input[onclick]").toArray()) {
    const btn = $(el);
    const label = clean(btn.text() || btn.attr("value") || "");
    const raw = btn.attr("data-url") || btn.attr("onclick") || "";
    if (!/search|biometric|punch|submit|view/i.test(`${label} ${raw}`)) continue;
    addCandidate(btn.attr("data-url") || "");
    const fnMatch =
      /(?:url\s*[:=]\s*|ajax\w*\s*\(|load\w*\s*\(|call\w*\s*\()\s*['"]([^'"]+)['"]/i.exec(
        raw,
      ) || /['"]([a-zA-Z0-9/_-]+)['"]/i.exec(raw);
    if (fnMatch) addCandidate(fnMatch[1]);
  }

  // Extract endpoints invoked inside inline <script> blocks (ajaxCall / $.ajax / $.post / fetch)
  for (const scriptEl of $("script").toArray()) {
    const scriptText = $(scriptEl).html() || "";
    if (!scriptText) continue;
    const callRegex =
      /(?:ajax\w*|load\w*|call\w*|\$\.(?:post|get|ajax)|url\s*[:=]|fetch)\s*\(?\s*(?:\{[^}]*?\burl\s*:\s*)?['"]([a-zA-Z0-9/_-]+)['"]/gi;
    for (const match of scriptText.matchAll(callRegex)) {
      addCandidate(match[1]);
    }
  }

  const bioRegex = /['"]([a-zA-Z0-9/_-]*biometric[a-zA-Z0-9/_-]*)['"]/gi;
  for (const match of html.matchAll(bioRegex)) {
    const candidate = normalizeVtopPath(match[1]);
    if (
      candidate &&
      /search|view|get|history|fetch|process|info|detail|list|report|data|punch|log|load/i.test(
        candidate,
      )
    ) {
      addCandidate(candidate);
    }
  }

  // Prefer endpoints different from the menu page itself when both are present
  const ordered = [
    ...candidates.filter((c) => c !== currentPagePath),
    ...candidates.filter((c) => c === currentPagePath),
  ];

  let dateField = "date";
  const altDateFields = [];
  const extraFields = {};
  const inputs = (form ? form.find("input") : $("input")).toArray();
  for (const el of inputs) {
    const name = $(el).attr("name") || $(el).attr("id") || "";
    const type = ($(el).attr("type") || "").toLowerCase();
    if (!name || /csrf|authorizedid/i.test(name)) continue;
    if (type === "hidden") {
      const val = $(el).attr("value");
      if (val !== undefined) extraFields[name] = String(val);
      continue;
    }
    if (type === "button" || type === "submit" || type === "reset") continue;
    if (
      /date|punch|from|cal|\bdt\b/i.test(name) ||
      /date|dd-mmm-yyyy/i.test($(el).attr("placeholder") || "")
    ) {
      if (dateField === "date") dateField = name;
      else if (!altDateFields.includes(name)) altDateFields.push(name);
    }
  }

  for (const scriptEl of $("script").toArray()) {
    const scriptText = $(scriptEl).html() || "";
    for (const match of scriptText.matchAll(
      /\b([a-zA-Z_][a-zA-Z0-9_]*(?:date|punch|from))\s*(?:=|:)/gi,
    )) {
      const param = match[1];
      if (!/csrf|authorized/i.test(param) && !altDateFields.includes(param)) {
        altDateFields.push(param);
      }
    }
  }

  const action = ordered[0] || null;
  if (!action) return null;
  return {
    action,
    dateField,
    extraFields,
    altDateFields,
    altActions: ordered.slice(1),
  };
}

export function extractBiometricSearch(html) {
  const full = extractBiometricSearchCandidates(html);
  return full ? { action: full.action, dateField: full.dateField } : null;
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
        /^(?:punchtime|recordedtime|time|datetime|punchdatetime|biometrictime|intime|punchdate)$/.test(h),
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
          /no\s*(?:biometric\s*)?(?:records?|punches?|data|attendance)\s*(?:found|available|in\s*table)?|records?\s*not\s*found/i.test(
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
    /no\s*(?:biometric\s*)?(?:records?|punches?|data|attendance)\s*(?:found|available|in\s*table)?|no data available|records?\s*not\s*found/i.test(
      bodyText,
    )
  ) {
    return { available: true, records: [] };
  }

  return { available: false, records: [] };
}


