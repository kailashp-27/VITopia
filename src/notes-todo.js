const STORAGE_KEY_PREFIX = "vtopia_notes_todo";

function storageKey(accountKey = "") {
  const normalized = String(accountKey || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  return normalized ? `${STORAGE_KEY_PREFIX}_${normalized}` : STORAGE_KEY_PREFIX;
}

function makeId(prefix = "item") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function extractCourseOptions(data) {
  const map = new Map();
  const sources = [
    ...(data?.attendance || []),
    ...(data?.overview?.timetable?.classes || []),
  ];
  for (const entry of sources) {
    const code = String(entry?.code || "")
      .trim()
      .toUpperCase();
    if (!code) continue;
    const title = String(entry?.title || entry?.courseTitle || "").trim();
    if (!map.has(code) || (!map.get(code).title && title)) {
      map.set(code, { code, title: title || code });
    }
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function loadNotesTodos(accountKey = "") {
  try {
    const raw = localStorage.getItem(storageKey(accountKey));
    if (!raw) return { todos: [], notes: [] };
    const parsed = JSON.parse(raw);
    return {
      todos: Array.isArray(parsed?.todos) ? parsed.todos : [],
      notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
    };
  } catch {
    return { todos: [], notes: [] };
  }
}

export function saveNotesTodos(accountKey = "", store) {
  const normalized = {
    todos: Array.isArray(store?.todos) ? store.todos : [],
    notes: Array.isArray(store?.notes) ? store.notes : [],
  };
  try {
    localStorage.setItem(storageKey(accountKey), JSON.stringify(normalized));
  } catch {}
  return normalized;
}

export function addTodo(
  store,
  {
    id = null,
    text,
    courseCode = "",
    courseTitle = "",
    dueDate = "",
    reminderEnabled = false,
    reminderTime = "09:00",
  },
) {
  const cleanText = String(text || "").trim();
  if (!cleanText) return store;
  const now = Date.now();
  const cleanDue = String(dueDate || "").trim();
  const item = {
    id: id || makeId("todo"),
    text: cleanText,
    courseCode: String(courseCode || "").trim().toUpperCase(),
    courseTitle: String(courseTitle || "").trim(),
    dueDate: cleanDue,
    reminderEnabled: Boolean(reminderEnabled && cleanDue),
    reminderTime: cleanDue && reminderEnabled ? String(reminderTime || "09:00").trim() : "",
    done: false,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...store,
    todos: [item, ...(store?.todos || [])],
  };
}

export function formatShortDueDate(isoDate) {
  const raw = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  try {
    const dt = new Date(`${raw}T12:00:00Z`);
    return dt.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return raw;
  }
}

export function computeTodoDueStatus(dueDate, todayIso, done = false, tomorrowIso = "") {
  const raw = String(dueDate || "").trim();
  if (!raw) return null;
  const shortLabel = formatShortDueDate(raw);
  if (done) {
    return { label: shortLabel, tone: "neutral" };
  }
  if (todayIso && raw < todayIso) {
    return { label: `Overdue · ${shortLabel}`, tone: "danger" };
  }
  if (todayIso && raw === todayIso) {
    return { label: "Due Today", tone: "warning" };
  }
  if (tomorrowIso && raw === tomorrowIso) {
    return { label: "Due Tomorrow", tone: "neutral" };
  }
  return { label: `Due ${shortLabel}`, tone: "neutral" };
}

export function computeReminderTriggerMs(dueDate, reminderTime = "09:00") {
  const dMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dueDate || "").trim());
  if (!dMatch) return null;
  const tMatch = /^(\d{1,2}):(\d{2})$/.exec(String(reminderTime || "09:00").trim());
  const hour = tMatch ? Number(tMatch[1]) : 9;
  const minute = tMatch ? Number(tMatch[2]) : 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const dt = new Date(
    Number(dMatch[1]),
    Number(dMatch[2]) - 1,
    Number(dMatch[3]),
    hour,
    minute,
    0,
    0,
  );
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function toggleTodo(store, id) {
  const now = Date.now();
  return {
    ...store,
    todos: (store?.todos || []).map((item) =>
      item.id === id ? { ...item, done: !item.done, updatedAt: now } : item,
    ),
  };
}

export function deleteTodo(store, id) {
  return {
    ...store,
    todos: (store?.todos || []).filter((item) => item.id !== id),
  };
}

export function clearCompletedTodos(store) {
  return {
    ...store,
    todos: (store?.todos || []).filter((item) => !item.done),
  };
}

export function upsertNote(store, { id = null, title = "", body = "", courseCode = "", courseTitle = "" }) {
  const cleanTitle = String(title || "").trim();
  const cleanBody = String(body || "").trim();
  if (!cleanTitle && !cleanBody) return store;
  const now = Date.now();
  const code = String(courseCode || "").trim().toUpperCase();
  const cTitle = code ? String(courseTitle || "").trim() : "";
  const existing = id ? (store?.notes || []).find((n) => n.id === id) : null;
  if (existing) {
    return {
      ...store,
      notes: (store?.notes || []).map((n) =>
        n.id === id
          ? {
              ...n,
              title: cleanTitle,
              body: cleanBody,
              courseCode: code,
              courseTitle: cTitle,
              updatedAt: now,
            }
          : n,
      ),
    };
  }
  const nextNote = {
    id: makeId("note"),
    title: cleanTitle,
    body: cleanBody,
    courseCode: code,
    courseTitle: cTitle,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...store,
    notes: [nextNote, ...(store?.notes || [])],
  };
}

export function deleteNote(store, id) {
  return {
    ...store,
    notes: (store?.notes || []).filter((n) => n.id !== id),
  };
}

export function filterItemsByCourse(items = [], filterCode = "ALL") {
  if (!filterCode || filterCode === "ALL") return items;
  if (filterCode === "GENERAL") {
    return items.filter((item) => !item.courseCode);
  }
  const normalized = String(filterCode).trim().toUpperCase();
  return items.filter((item) => item.courseCode === normalized);
}
