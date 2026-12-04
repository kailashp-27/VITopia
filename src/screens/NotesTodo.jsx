import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Copy,
  FileText,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  addTodo,
  clearCompletedTodos,
  computeReminderTriggerMs,
  computeTodoDueStatus,
  deleteNote,
  deleteTodo,
  extractCourseOptions,
  filterItemsByCourse,
  formatShortDueDate,
  loadNotesTodos,
  saveNotesTodos,
  toggleTodo,
  upsertNote,
} from "../notes-todo.js";
import { todayISO } from "../calendar-utils.js";
import { formatClock12, shiftDate } from "../schedule.js";
import {
  cancelNativeTodoReminder,
  isCapacitorNative,
  requestSyncNotificationPermission,
  scheduleNativeTodoReminder,
  triggerLightHaptic,
} from "../native-bridge.js";

const REMINDER_PRESETS = [
  { value: "09:00", label: "9:00 AM" },
  { value: "18:00", label: "6:00 PM" },
  { value: "20:00", label: "8:00 PM" },
];

function createItemId(prefix = "todo") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatShortTimestamp(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
    });
  } catch {
    return "";
  }
}

export default function NotesTodo({
  data,
  demoMode = false,
  initialCourse = "",
  initialTab = "todo",
}) {
  const accountKey = demoMode
    ? "DEMO"
    : data?.overview?.profile?.registration || "";
  const courses = useMemo(() => extractCourseOptions(data), [data]);
  const normalizedInitial = String(initialCourse || "").trim().toUpperCase();
  const resolvedTab = initialTab === "notes" ? "notes" : "todo";
  const today = todayISO();
  const tomorrow = shiftDate(today, 1);

  const [tab, setTab] = useState(resolvedTab);
  const [store, setStore] = useState(() => loadNotesTodos(accountKey));
  const [filterCourse, setFilterCourse] = useState(
    normalizedInitial || "ALL",
  );

  // To-Do form state
  const [todoText, setTodoText] = useState("");
  const [todoCourse, setTodoCourse] = useState(normalizedInitial);
  const [todoDue, setTodoDue] = useState("");
  const [todoReminder, setTodoReminder] = useState(false);
  const [todoTime, setTodoTime] = useState("09:00");
  const [reminderHint, setReminderHint] = useState("");
  const dateInputRef = useRef(null);
  const timeInputRef = useRef(null);

  // Note editor state
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteCourse, setNoteCourse] = useState(normalizedInitial);
  const [copiedId, setCopiedId] = useState(null);

  useEffect(() => {
    setStore(loadNotesTodos(accountKey));
  }, [accountKey]);

  useEffect(() => {
    setTab(resolvedTab);
  }, [resolvedTab]);

  useEffect(() => {
    setFilterCourse(normalizedInitial || "ALL");
    setTodoCourse(normalizedInitial);
    setNoteCourse(normalizedInitial);
  }, [normalizedInitial]);

  const updateStore = (updater) => {
    setStore((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      saveNotesTodos(accountKey, next);
      return next;
    });
  };

  const courseTitleFor = (code) =>
    courses.find((c) => c.code === code)?.title || "";

  const activeItems = tab === "todo" ? store.todos : store.notes;
  const usedCourses = useMemo(() => {
    const codes = new Set();
    for (const item of activeItems) {
      if (item.courseCode) codes.add(item.courseCode);
    }
    return [...codes].sort();
  }, [activeItems]);

  const filteredTodos = useMemo(() => {
    const list = filterItemsByCourse(store.todos, filterCourse);
    return [...list].sort(
      (a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt,
    );
  }, [store.todos, filterCourse]);

  const filteredNotes = useMemo(() => {
    const list = filterItemsByCourse(store.notes, filterCourse);
    return [...list].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
    );
  }, [store.notes, filterCourse]);

  const completedCount = store.todos.filter((t) => t.done).length;
  const openCount = store.todos.length - completedCount;

  const isCustomDate = Boolean(todoDue && todoDue !== today && todoDue !== tomorrow);
  const isPresetTime = REMINDER_PRESETS.some((p) => p.value === todoTime);

  const selectDueDate = (nextDue) => {
    void triggerLightHaptic();
    setTodoDue(nextDue);
    setReminderHint("");
    if (!nextDue) {
      setTodoReminder(false);
    }
  };

  const openPickerSafe = (ref) => {
    try {
      ref.current?.showPicker?.();
    } catch {}
  };

  const handleToggleReminder = async () => {
    void triggerLightHaptic();
    const next = !todoReminder;
    setTodoReminder(next);
    setReminderHint("");
    if (next && isCapacitorNative()) {
      await requestSyncNotificationPermission();
    }
  };

  const handleAddTodo = async (e) => {
    e.preventDefault();
    const cleanText = todoText.trim();
    if (!cleanText) return;
    void triggerLightHaptic();

    const newId = createItemId("todo");
    const wantReminder = Boolean(todoDue && todoReminder);
    let scheduledReminder = wantReminder;

    if (wantReminder) {
      const triggerAtMs = computeReminderTriggerMs(todoDue, todoTime);
      if (triggerAtMs && triggerAtMs <= Date.now()) {
        scheduledReminder = false;
        setReminderHint("Chosen reminder time already passed, so task was saved without an alarm.");
      } else if (triggerAtMs && isCapacitorNative()) {
        await requestSyncNotificationPermission();
        const ok = await scheduleNativeTodoReminder({
          id: newId,
          text: cleanText,
          courseCode: todoCourse,
          triggerAtMs,
        });
        if (!ok) {
          scheduledReminder = false;
          setReminderHint("Task saved, but Android alarm permission was unavailable.");
        }
      } else {
        setReminderHint("");
      }
    } else {
      setReminderHint("");
    }

    updateStore((prev) =>
      addTodo(prev, {
        id: newId,
        text: cleanText,
        courseCode: todoCourse,
        courseTitle: courseTitleFor(todoCourse),
        dueDate: todoDue,
        reminderEnabled: scheduledReminder,
        reminderTime: todoTime,
      }),
    );

    setTodoText("");
    setTodoDue("");
    setTodoReminder(false);
    setTodoTime("09:00");
  };

  const handleToggleTodoItem = async (item) => {
    void triggerLightHaptic();
    const markingDone = !item.done;
    updateStore((prev) => toggleTodo(prev, item.id));
    if (markingDone) {
      await cancelNativeTodoReminder(item.id);
    } else if (item.reminderEnabled && item.dueDate) {
      const triggerAtMs = computeReminderTriggerMs(item.dueDate, item.reminderTime || "09:00");
      if (triggerAtMs && triggerAtMs > Date.now()) {
        await scheduleNativeTodoReminder({
          id: item.id,
          text: item.text,
          courseCode: item.courseCode,
          triggerAtMs,
        });
      }
    }
  };

  const handleDeleteTodoItem = async (item) => {
    void triggerLightHaptic();
    updateStore((prev) => deleteTodo(prev, item.id));
    await cancelNativeTodoReminder(item.id);
  };

  const handleClearCompleted = async () => {
    void triggerLightHaptic();
    const completedIds = store.todos.filter((t) => t.done).map((t) => t.id);
    updateStore(clearCompletedTodos);
    for (const id of completedIds) {
      await cancelNativeTodoReminder(id);
    }
  };

  const handleSaveNote = (e) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteBody.trim()) return;
    void triggerLightHaptic();
    updateStore((prev) =>
      upsertNote(prev, {
        id: editingNoteId,
        title: noteTitle,
        body: noteBody,
        courseCode: noteCourse,
        courseTitle: courseTitleFor(noteCourse),
      }),
    );
    setEditingNoteId(null);
    setNoteTitle("");
    setNoteBody("");
  };

  const handleEditNote = (note) => {
    void triggerLightHaptic();
    setEditingNoteId(note.id);
    setNoteTitle(note.title || "");
    setNoteBody(note.body || "");
    setNoteCourse(note.courseCode || "");
  };

  const cancelEditNote = () => {
    setEditingNoteId(null);
    setNoteTitle("");
    setNoteBody("");
    setNoteCourse(normalizedInitial);
  };

  const handleCopyNote = async (note) => {
    const payload = [note.title, note.body].filter(Boolean).join("\n");
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(note.id);
      setTimeout(() => setCopiedId((cur) => (cur === note.id ? null : cur)), 1600);
    } catch {}
  };

  return (
    <div className="notes-todo-screen">
      <div className="notes-todo-tabs" role="tablist" aria-label="Notes and To-Do view">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "todo"}
          className={tab === "todo" ? "is-active" : ""}
          onClick={() => {
            void triggerLightHaptic();
            setTab("todo");
            setFilterCourse("ALL");
          }}
        >
          <CheckSquare size={15} aria-hidden="true" />
          <span>To-Do</span>
          {openCount > 0 ? <em className="notes-tab-badge">{openCount}</em> : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "notes"}
          className={tab === "notes" ? "is-active" : ""}
          onClick={() => {
            void triggerLightHaptic();
            setTab("notes");
            setFilterCourse("ALL");
          }}
        >
          <FileText size={15} aria-hidden="true" />
          <span>Notes</span>
          {store.notes.length > 0 ? (
            <em className="notes-tab-badge">{store.notes.length}</em>
          ) : null}
        </button>
      </div>

      {activeItems.length > 0 ? (
        <div className="notes-filter-row" role="group" aria-label="Filter by course">
          <button
            type="button"
            className={`notes-filter-chip ${filterCourse === "ALL" ? "is-active" : ""}`}
            onClick={() => setFilterCourse("ALL")}
          >
            All
          </button>
          <button
            type="button"
            className={`notes-filter-chip ${filterCourse === "GENERAL" ? "is-active" : ""}`}
            onClick={() => setFilterCourse("GENERAL")}
          >
            No course
          </button>
          {usedCourses.map((code) => (
            <button
              type="button"
              key={code}
              className={`notes-filter-chip ${filterCourse === code ? "is-active" : ""}`}
              onClick={() => setFilterCourse(code)}
            >
              {code}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "todo" ? (
        <>
          <form className="notes-composer-card" onSubmit={(e) => void handleAddTodo(e)}>
            <input
              type="text"
              className="notes-input"
              placeholder="Add a task, DA deadline, or study reminder…"
              value={todoText}
              onChange={(e) => setTodoText(e.target.value)}
              maxLength={200}
            />

            <select
              aria-label="Course for to-do item"
              className="notes-select"
              value={todoCourse}
              onChange={(e) => setTodoCourse(e.target.value)}
            >
              <option value="">No course (General)</option>
              {courses.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                  {c.title && c.title !== c.code ? ` · ${c.title}` : ""}
                </option>
              ))}
            </select>

            <div className="todo-date-picker-block">
              <div className="todo-field-label">
                <span>Due date</span>
                <small>Highlights deadlines &amp; enables reminders</small>
              </div>
              <div className="todo-date-chips" role="group" aria-label="Due date options">
                <button
                  type="button"
                  className={`todo-choice-chip ${!todoDue ? "is-active" : ""}`}
                  onClick={() => selectDueDate("")}
                >
                  No date
                </button>
                <button
                  type="button"
                  className={`todo-choice-chip ${todoDue === today ? "is-active" : ""}`}
                  onClick={() => selectDueDate(today)}
                >
                  Today
                </button>
                <button
                  type="button"
                  className={`todo-choice-chip ${todoDue === tomorrow ? "is-active" : ""}`}
                  onClick={() => selectDueDate(tomorrow)}
                >
                  Tomorrow
                </button>
                <label
                  className={`todo-choice-chip todo-date-trigger ${isCustomDate ? "is-active" : ""}`}
                  onClick={() => openPickerSafe(dateInputRef)}
                >
                  <Calendar size={12} aria-hidden="true" />
                  <span>{isCustomDate ? formatShortDueDate(todoDue) : "Pick date"}</span>
                  <input
                    ref={dateInputRef}
                    type="date"
                    aria-label="Pick due date"
                    className="todo-native-picker-input"
                    min={today}
                    value={todoDue}
                    onChange={(e) => selectDueDate(e.target.value)}
                  />
                </label>
              </div>
            </div>

            {todoDue ? (
              <div className="todo-reminder-box">
                <div className="todo-reminder-head">
                  <div className="todo-reminder-copy">
                    <span className="todo-reminder-title">
                      <Bell size={13} aria-hidden="true" />
                      <span>Phone reminder</span>
                    </span>
                    <small>
                      {isCapacitorNative()
                        ? `Notification at ${formatClock12(todoTime)} on ${formatShortDueDate(todoDue)}`
                        : `Schedules an Android APK notification on ${formatShortDueDate(todoDue)}`}
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={todoReminder}
                    aria-label="Enable phone reminder notification"
                    className={`todo-reminder-switch ${todoReminder ? "is-on" : ""}`}
                    onClick={() => void handleToggleReminder()}
                  >
                    <span className="todo-reminder-thumb" />
                  </button>
                </div>

                {todoReminder ? (
                  <div className="todo-time-chips" role="group" aria-label="Reminder time">
                    {REMINDER_PRESETS.map((preset) => (
                      <button
                        type="button"
                        key={preset.value}
                        className={`todo-choice-chip ${todoTime === preset.value ? "is-active" : ""}`}
                        onClick={() => {
                          void triggerLightHaptic();
                          setTodoTime(preset.value);
                          setReminderHint("");
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <label
                      className={`todo-choice-chip todo-date-trigger ${!isPresetTime ? "is-active" : ""}`}
                      onClick={() => openPickerSafe(timeInputRef)}
                    >
                      <Clock size={12} aria-hidden="true" />
                      <span>{!isPresetTime ? formatClock12(todoTime) : "Custom"}</span>
                      <input
                        ref={timeInputRef}
                        type="time"
                        aria-label="Custom reminder time"
                        className="todo-native-picker-input"
                        value={todoTime}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          setTodoTime(e.target.value);
                          setReminderHint("");
                        }}
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}

            {reminderHint ? <p className="todo-reminder-hint">{reminderHint}</p> : null}

            <button
              type="submit"
              className="notes-primary-btn notes-submit-full"
              disabled={!todoText.trim()}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Add task</span>
            </button>
          </form>

          {filteredTodos.length > 0 ? (
            <section className="notes-list-section" aria-label="To-do items">
              <div className="notes-list-head">
                <span>
                  {filteredTodos.filter((t) => !t.done).length} pending
                </span>
                {completedCount > 0 ? (
                  <button
                    type="button"
                    className="text-button notes-clear-btn"
                    onClick={() => void handleClearCompleted()}
                  >
                    Clear completed
                  </button>
                ) : null}
              </div>

              <div className="todo-items-list" role="list">
                {filteredTodos.map((item) => {
                  const dueInfo = computeTodoDueStatus(
                    item.dueDate,
                    today,
                    item.done,
                    tomorrow,
                  );
                  return (
                    <article
                      key={item.id}
                      className={`todo-item-card ${item.done ? "is-done" : ""}`}
                      role="listitem"
                    >
                      <button
                        type="button"
                        className={`todo-checkbox ${item.done ? "is-checked" : ""}`}
                        aria-label={item.done ? "Mark task incomplete" : "Mark task complete"}
                        aria-pressed={item.done}
                        onClick={() => void handleToggleTodoItem(item)}
                      >
                        {item.done ? <Check size={12} strokeWidth={3} /> : null}
                      </button>
                      <div className="todo-item-body">
                        <p>{item.text}</p>
                        <div className="notes-tags-row">
                          <span
                            className={`notes-course-pill ${item.courseCode ? "is-course" : "is-general"}`}
                          >
                            {item.courseCode ? (
                              <>
                                <BookOpen size={10} aria-hidden="true" />
                                <span>
                                  {item.courseCode}
                                  {item.courseTitle && item.courseTitle !== item.courseCode
                                    ? ` · ${item.courseTitle}`
                                    : ""}
                                </span>
                              </>
                            ) : (
                              <span>No course</span>
                            )}
                          </span>
                          {dueInfo ? (
                            <span
                              className={`notes-due-pill ${
                                dueInfo.tone === "danger"
                                  ? "is-danger"
                                  : dueInfo.tone === "warning"
                                    ? "is-warning"
                                    : ""
                              }`}
                            >
                              {dueInfo.label}
                            </span>
                          ) : null}
                          {item.reminderEnabled && item.dueDate && !item.done ? (
                            <span className="notes-reminder-pill">
                              <Bell size={10} aria-hidden="true" />
                              <span>{formatClock12(item.reminderTime || "09:00")}</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-button notes-delete-btn"
                        aria-label="Delete task"
                        onClick={() => void handleDeleteTodoItem(item)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : (
            <div className="notes-empty-card">
              <CheckSquare size={22} aria-hidden="true" />
              <p>
                {filterCourse === "ALL"
                  ? "No tasks yet. Add one above for a course or general reminder."
                  : "No tasks match this filter."}
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <form className="notes-composer-card" onSubmit={handleSaveNote}>
            <input
              type="text"
              className="notes-input"
              placeholder="Note title (optional)"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              maxLength={120}
            />
            <textarea
              className="notes-textarea"
              placeholder="Write lecture notes, syllabus topics, lab instructions, or quick reminders…"
              rows={4}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
            />
            <div className="notes-composer-meta">
              <select
                aria-label="Course for note"
                className="notes-select"
                value={noteCourse}
                onChange={(e) => setNoteCourse(e.target.value)}
              >
                <option value="">No course (General)</option>
                {courses.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                    {c.title && c.title !== c.code ? ` · ${c.title}` : ""}
                  </option>
                ))}
              </select>
              {editingNoteId ? (
                <button
                  type="button"
                  className="notes-secondary-btn"
                  onClick={cancelEditNote}
                >
                  Cancel
                </button>
              ) : null}
              <button
                type="submit"
                className="notes-primary-btn"
                disabled={!noteTitle.trim() && !noteBody.trim()}
              >
                <Plus size={15} aria-hidden="true" />
                <span>{editingNoteId ? "Update" : "Save"}</span>
              </button>
            </div>
          </form>

          {filteredNotes.length > 0 ? (
            <section className="notes-cards-list" aria-label="Saved notes">
              {filteredNotes.map((note) => (
                <article
                  key={note.id}
                  className={`saved-note-card is-clickable ${editingNoteId === note.id ? "is-editing" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleEditNote(note)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleEditNote(note);
                    }
                  }}
                >
                  <div className="saved-note-head">
                    <div className="saved-note-meta">
                      <span
                        className={`notes-course-pill ${note.courseCode ? "is-course" : "is-general"}`}
                      >
                        {note.courseCode
                          ? `${note.courseCode}${note.courseTitle && note.courseTitle !== note.courseCode ? ` · ${note.courseTitle}` : ""}`
                          : "No course"}
                      </span>
                      <small>{formatShortTimestamp(note.updatedAt || note.createdAt)}</small>
                    </div>
                    <div
                      className="saved-note-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="icon-button notes-action-btn"
                        aria-label="Copy note"
                        onClick={() => void handleCopyNote(note)}
                      >
                        {copiedId === note.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      <button
                        type="button"
                        className="icon-button notes-action-btn"
                        aria-label="Edit note"
                        onClick={() => handleEditNote(note)}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-button notes-delete-btn"
                        aria-label="Delete note"
                        onClick={() => {
                          void triggerLightHaptic();
                          if (editingNoteId === note.id) cancelEditNote();
                          updateStore((prev) => deleteNote(prev, note.id));
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {note.title ? <h3>{note.title}</h3> : null}
                  {note.body ? <p className="saved-note-body">{note.body}</p> : null}
                </article>
              ))}
            </section>
          ) : (
            <div className="notes-empty-card">
              <FileText size={22} aria-hidden="true" />
              <p>
                {filterCourse === "ALL"
                  ? "No notes saved yet. Pick a course or choose No course to write one."
                  : "No notes match this filter."}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
