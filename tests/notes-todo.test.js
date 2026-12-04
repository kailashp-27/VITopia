import test from "node:test";
import assert from "node:assert/strict";
import {
  addTodo,
  clearCompletedTodos,
  computeReminderTriggerMs,
  computeTodoDueStatus,
  deleteNote,
  deleteTodo,
  extractCourseOptions,
  filterItemsByCourse,
  loadNotesTodos,
  saveNotesTodos,
  toggleTodo,
  upsertNote,
} from "../src/notes-todo.js";

test("extractCourseOptions deduplicates synced courses from attendance and timetable", () => {
  const data = {
    attendance: [
      { code: "BCSE301L", title: "Operating Systems" },
      { code: "BCSE302L", title: "Database Systems" },
    ],
    overview: {
      timetable: {
        classes: [
          { code: "bcse301l", title: "Operating Systems" },
          { code: "BMAT202P", title: "Probability Lab" },
        ],
      },
    },
  };
  const opts = extractCourseOptions(data);
  assert.deepEqual(opts, [
    { code: "BCSE301L", title: "Operating Systems" },
    { code: "BCSE302L", title: "Database Systems" },
    { code: "BMAT202P", title: "Probability Lab" },
  ]);
});

test("notes and todos support course-linked and general items with CRUD and filtering", () => {
  let store = { todos: [], notes: [] };
  store = addTodo(store, { text: "Buy lab record book" });
  store = addTodo(store, {
    text: "Submit DA-2",
    courseCode: "BCSE301L",
    courseTitle: "Operating Systems",
    dueDate: "2026-12-08",
  });
  assert.equal(store.todos.length, 2);
  assert.equal(store.todos[0].courseCode, "BCSE301L");
  assert.equal(store.todos[1].courseCode, "");

  assert.equal(filterItemsByCourse(store.todos, "GENERAL").length, 1);
  assert.equal(filterItemsByCourse(store.todos, "BCSE301L").length, 1);

  const daId = store.todos[0].id;
  store = toggleTodo(store, daId);
  assert.equal(store.todos[0].done, true);
  store = clearCompletedTodos(store);
  assert.equal(store.todos.length, 1);
  store = deleteTodo(store, store.todos[0].id);
  assert.equal(store.todos.length, 0);

  store = upsertNote(store, {
    title: "Exam checklist",
    body: "Bring ID card & calculator",
    courseCode: "",
  });
  store = upsertNote(store, {
    title: "Module 3",
    body: "Deadlocks & Banker algorithm",
    courseCode: "BCSE301L",
    courseTitle: "Operating Systems",
  });
  assert.equal(store.notes.length, 2);

  const noteId = store.notes[0].id;
  store = upsertNote(store, {
    id: noteId,
    title: "Module 3 Updated",
    body: "Deadlocks, Banker & Semaphores",
    courseCode: "BCSE301L",
    courseTitle: "Operating Systems",
  });
  assert.equal(store.notes.length, 2);
  assert.equal(store.notes[0].title, "Module 3 Updated");

  store = deleteNote(store, noteId);
  assert.equal(store.notes.length, 1);
});

test("saveNotesTodos and loadNotesTodos persist per account key cleanly", () => {
  const mem = new Map();
  const origStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  try {
    const sample = addTodo({ todos: [], notes: [] }, { text: "Check syllabus" });
    saveNotesTodos("23BCE1042", sample);
    const loaded = loadNotesTodos("23bce1042");
    assert.equal(loaded.todos.length, 1);
    assert.equal(loaded.todos[0].text, "Check syllabus");
    assert.deepEqual(loadNotesTodos("OTHER"), { todos: [], notes: [] });
  } finally {
    globalThis.localStorage = origStorage;
  }
});

test("todo reminders store notification metadata and compute due statuses accurately", () => {
  const store = addTodo(
    { todos: [], notes: [] },
    {
      id: "todo_custom_1",
      text: "Submit DBMS DA",
      courseCode: "BCSE302L",
      dueDate: "2026-12-06",
      reminderEnabled: true,
      reminderTime: "18:00",
    },
  );
  assert.equal(store.todos[0].id, "todo_custom_1");
  assert.equal(store.todos[0].reminderEnabled, true);
  assert.equal(store.todos[0].reminderTime, "18:00");

  assert.deepEqual(computeTodoDueStatus("2026-12-03", "2026-12-04", false, "2026-12-05"), {
    label: "Overdue · 3 Dec",
    tone: "danger",
  });
  assert.deepEqual(computeTodoDueStatus("2026-12-04", "2026-12-04", false, "2026-12-05"), {
    label: "Due Today",
    tone: "warning",
  });
  assert.deepEqual(computeTodoDueStatus("2026-12-05", "2026-12-04", false, "2026-12-05"), {
    label: "Due Tomorrow",
    tone: "neutral",
  });
  assert.deepEqual(computeTodoDueStatus("2026-12-04", "2026-12-04", true, "2026-12-05"), {
    label: "4 Dec",
    tone: "neutral",
  });

  const triggerMs = computeReminderTriggerMs("2026-12-06", "18:30");
  assert.equal(typeof triggerMs, "number");
  const dt = new Date(triggerMs);
  assert.equal(dt.getFullYear(), 2026);
  assert.equal(dt.getMonth(), 11);
  assert.equal(dt.getDate(), 6);
  assert.equal(dt.getHours(), 18);
  assert.equal(dt.getMinutes(), 30);
  assert.equal(computeReminderTriggerMs("invalid", "18:30"), null);
});
