import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAttendanceDetailEndpoint,
  parseAttendanceDetails,
  parseODDetails,
  parseODReferences,
  parseStudentOdDetails,
  matchOdReason,
} from "../lib/overview-parsers.js";
import { fetchOverview } from "../lib/overview.js";
import {
  collectOdItems,
  findCourseHistory,
  findNextCourseClasses,
  parseVtopDateMs,
  projectCourseMiniSim,
  sortRecordsNewestFirst,
  summarizeAttendanceRecords,
} from "../src/attendance-history.js";

test("parseAttendanceDetails extracts date-wise Present, Absent, and On Duty records while keeping parseODDetails compatible", () => {
  const html = `
    <table>
      <thead>
        <tr>
          <th>Sl.No.</th>
          <th>Date</th>
          <th>Slot</th>
          <th>Day And Timing</th>
          <th>Attendance Status</th>
        </tr>
      </thead>
      <tbody>
        <tr><td>1</td><td>02-Nov-2026</td><td>A1</td><td>MON, 08:00 - 08:50</td><td>Present</td></tr>
        <tr><td>2</td><td>04-Nov-2026</td><td>A1</td><td>WED, 09:00 - 09:50</td><td>Absent</td></tr>
        <tr><td>3</td><td>06-Nov-2026</td><td>TA1</td><td>FRI, 10:00 - 11:40</td><td>On Duty (Hackathon)</td></tr>
        <tr><td>4</td><td>09-Nov-2026</td><td>A1</td><td>MON, 08:00 - 08:50</td><td>Cancelled</td></tr>
      </tbody>
    </table>
  `;

  const detail = parseAttendanceDetails(html);
  assert.equal(detail.entries, 1);
  assert.equal(detail.recorded, 3);
  assert.equal(detail.hours, 2);
  assert.equal(detail.records.length, 3);
  assert.deepEqual(detail.records[0], {
    date: "02-Nov-2026",
    slot: "A1",
    day: "",
    timing: "MON, 08:00 - 08:50",
    status: "Present",
    kind: "present",
    rawStatus: "Present",
    hours: 1,
  });
  assert.equal(detail.records[1].kind, "absent");
  assert.equal(detail.records[2].kind, "od");
  assert.equal(detail.records[2].hours, 2);
  assert.equal(detail.records[2].rawStatus, "On Duty (Hackathon)");

  assert.deepEqual(parseODDetails(html), {
    entries: 1,
    recorded: 3,
    hours: 2,
  });
});

test("fetchOverview populates attendanceHistory.byCourse alongside OD totals", async () => {
  const client = {
    authenticated: async (path, payload) => {
      if (path === "processViewStudentAttendance") {
        return `<table>
          <tr><td>BCSE302L</td><td><button onclick="processViewAttendanceDetail('C1','A1')">View</button></td></tr>
          <tr><td>BCSE302P</td><td><button onclick="processViewAttendanceDetail('C2','L3+L4')">View</button></td></tr>
        </table>`;
      }
      if (path === "processViewAttendanceDetail") {
        if (payload.classId === "C1") {
          return `<table><tr><th>Date</th><th>Day And Timing</th><th>Status</th></tr>
            <tr><td>02-Nov-2026</td><td>08:00 - 08:50</td><td>Present</td></tr>
            <tr><td>04-Nov-2026</td><td>08:00 - 08:50</td><td>Absent</td></tr></table>`;
        }
        return `<table><tr><th>Date</th><th>Day And Timing</th><th>Status</th></tr>
          <tr><td>03-Nov-2026</td><td>09:50 - 11:30</td><td>On Duty</td></tr></table>`;
      }
      return "";
    },
  };

  const result = await fetchOverview(client, "SEM2026");
  assert.equal(result.attendanceHistory.available, true);
  assert.equal(result.attendanceHistory.byCourse["BCSE302L::A1"].records.length, 2);
  assert.equal(result.attendanceHistory.byCourse["BCSE302P::L3+L4"].records.length, 1);
  assert.equal(result.attendanceHistory.byCourse["BCSE302P::L3+L4"].records[0].kind, "od");
  assert.equal(result.ods.hours, 2);
});

test("parseODReferences and parseAttendanceDetails support redesigned VTOP callStudentAttendanceDetailDisplay markup", async () => {
  const attendanceHtml = `<table id="AttendanceDetailDataTable">
    <tr><th>Sl.No.</th><th>Course Detail</th><th>Class Detail</th><th>Attendance Detail</th></tr>
    <tr>
      <td>1</td>
      <td>BCSE204L - Design and Analysis of Algorithms - Theory Only</td>
      <td>CH2026270100860 - A1+TA1 - AB3-604</td>
      <td><a onclick="javascript: callStudentAttendanceDetailDisplay('CH20262701','24BRS0000','CH_BCSE204L_00100','TH');">View</a></td>
    </tr>
  </table>`;
  const refs = parseODReferences(attendanceHtml);
  assert.deepEqual(refs, [
    {
      mode: "display",
      semesterSubId: "CH20262701",
      registerNumber: "24BRS0000",
      courseId: "CH_BCSE204L_00100",
      courseType: "TH",
      slot: "A1+TA1",
      code: "BCSE204L",
    },
  ]);

  const detailHtml = `
    <table id="StudentCourseDetailDataTable">
      <tr><th>Course Detail</th><th>Attendance Status</th></tr>
      <tr><td>BCSE204L - DAA</td><td>Present : 1 Absent : 0 On Duty : 1</td></tr>
    </table>
    <table id="StudentAttendanceDetailDataTable">
      <tr><th>Sl.No.</th><th>Date</th><th>Slot</th><th>Day / Time</th><th>Status</th></tr>
      <tr><td>1</td><td>02-11-2026</td><td>A1</td><td>MON / 08:00-08:50</td><td>Present</td></tr>
      <tr><td>2</td><td>04-11-2026</td><td>TA1</td><td>WED / 09:00-09:50</td><td>On Duty</td></tr>
    </table>`;
  const detail = parseAttendanceDetails(detailHtml);
  assert.equal(detail.entries, 1);
  assert.equal(detail.recorded, 2);
  assert.equal(detail.hours, 1);
  assert.equal(detail.records[1].kind, "od");
});

test("parseStudentOdDetails and matchOdReason attach OD event remarks and categories by date and timing", async () => {
  const odListHtml = `<table id="example1">
    <thead><tr><th>Sl.No</th><th>Type</th><th>Reason</th><th>Basis</th><th>Date</th><th>Time</th><th>Remarks</th></tr></thead>
    <tbody>
      <tr><td>1</td><td>On Duty</td><td>Other Cultural Fests</td><td>Hours in a Day</td><td>23-Oct-2026 to 23-Oct-2026</td><td>08:00 Hrs to 11:40 Hrs</td><td>AWS FRONTIER</td></tr>
      <tr><td>2</td><td>On Duty</td><td>Tech Events</td><td>Full Day</td><td>08-Oct-2026 to 09-Oct-2026</td><td>-</td><td>TECHNO COMMITTEE</td></tr>
    </tbody>
  </table>`;
  const parsed = parseStudentOdDetails(odListHtml);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].remarks, "AWS FRONTIER");
  assert.equal(parsed[0].reason, "Other Cultural Fests");

  assert.deepEqual(
    matchOdReason({ date: "23-10-2026", timing: "FRI / 09:50-10:40" }, parsed),
    { remarks: "AWS FRONTIER", reason: "Other Cultural Fests" },
  );
  assert.deepEqual(
    matchOdReason({ date: "08-10-2026", timing: "THU / 08:00-08:50" }, parsed),
    { remarks: "TECHNO COMMITTEE", reason: "Tech Events" },
  );
  assert.equal(
    matchOdReason({ date: "01-01-2026", timing: "08:00-08:50" }, parsed),
    null,
  );
  assert.deepEqual(
    matchOdReason({ date: "Fri, 23-10-2026", timing: "09:50-10:40" }, parsed),
    { remarks: "AWS FRONTIER", reason: "Other Cultural Fests" },
  );

  const eventOnlyHtml = `<table><tr><th>Date</th><th>Event</th></tr><tr><td>24-Oct-2026</td><td>Hackathon</td></tr></table>`;
  const eventParsed = parseStudentOdDetails(eventOnlyHtml);
  assert.equal(eventParsed.length, 1);
  assert.equal(eventParsed[0].remarks, "Hackathon");

  const noRecordsHtml = `<table><thead><tr><th>Date</th><th>Status</th></tr></thead><tbody><tr><td colspan="2">No Record(s) Found</td></tr></tbody></table>`;
  assert.equal(parseAttendanceDetails(noRecordsHtml).recorded, 0);

  const client = {
    authenticated: async (path) => {
      if (path === "processViewStudentAttendance") {
        return `<table><tr><td>BCSE204L</td><td><a onclick="callStudentAttendanceDetailDisplay('CH20262701','24BRS0000','C1','TH')">View</a></td></tr></table>`;
      }
      if (path === "searchStudentOdDetails") return odListHtml;
      if (path === "processViewAttendanceDetail") {
        return `<table id="StudentAttendanceDetailDataTable">
          <tr><th>Date</th><th>Slot</th><th>Day / Time</th><th>Status</th></tr>
          <tr><td>23-10-2026</td><td>TA1</td><td>FRI / 09:50-10:40</td><td>On Duty</td></tr>
        </table>`;
      }
      return "";
    },
  };
  const overview = await fetchOverview(client, "CH20262701");
  assert.equal(overview.ods.items.length, 1);
  assert.equal(overview.ods.items[0].remarks, "AWS FRONTIER");
  assert.equal(overview.ods.items[0].reason, "Other Cultural Fests");
});

test("findCourseHistory resolves exact, whitespace-normalized, and lab/theory embedded matches", () => {
  const history = {
    available: true,
    byCourse: {
      "BCSE301E::A1+TA1": { code: "BCSE301E", slot: "A1+TA1", records: [{ kind: "present" }] },
      "BCSE301E::L31+L32": { code: "BCSE301E", slot: "L31+L32", records: [{ kind: "od" }] },
      "BMAT201L::C1": { code: "BMAT201L", slot: "C1", records: [{ kind: "absent" }] },
    },
  };

  assert.equal(
    findCourseHistory({ code: "BCSE301E", slot: "A1 + TA1", type: "Embedded Theory" }, history)?.slot,
    "A1+TA1",
  );
  assert.equal(
    findCourseHistory({ code: "BCSE301E", slot: "", type: "Embedded Lab" }, history)?.slot,
    "L31+L32",
  );
  assert.equal(
    findCourseHistory({ code: "BMAT201L", slot: "", type: "Theory" }, history)?.slot,
    "C1",
  );
  assert.equal(findCourseHistory({ code: "UNKNOWN101", slot: "F1" }, history), null);
});

test("sortRecordsNewestFirst sorts VTOP dates descending and summarizeAttendanceRecords counts statuses", () => {
  assert.equal(parseVtopDateMs("13-Nov-2026"), Date.UTC(2026, 10, 13));
  assert.equal(parseVtopDateMs("2026-11-02"), Date.UTC(2026, 10, 2));

  const sorted = sortRecordsNewestFirst([
    { date: "02-Nov-2026", kind: "present" },
    { date: "13-Nov-2026", kind: "od" },
    { date: "09-Nov-2026", kind: "absent" },
  ]);
  assert.deepEqual(
    sorted.map((r) => r.date),
    ["13-Nov-2026", "09-Nov-2026", "02-Nov-2026"],
  );
  assert.deepEqual(summarizeAttendanceRecords(sorted), {
    present: 1,
    absent: 1,
    od: 1,
    total: 3,
  });
});

test("fetchOverview populates ods.items and collectOdItems enriches titles and sorts newest-first", async () => {
  const client = {
    authenticated: async (path, payload) => {
      if (path === "processViewStudentAttendance") {
        return `<table>
          <tr><td>BCSE302L</td><td><button onclick="processViewAttendanceDetail('C1','A1')">View</button></td></tr>
          <tr><td>BCSE302P</td><td><button onclick="processViewAttendanceDetail('C2','L3+L4')">View</button></td></tr>
        </table>`;
      }
      if (path === "processViewAttendanceDetail") {
        if (payload.classId === "C1") {
          return `<table><tr><th>Date</th><th>Day And Timing</th><th>Status</th></tr>
            <tr><td>02-Nov-2026</td><td>08:00 - 08:50</td><td>On Duty (Seminar)</td></tr></table>`;
        }
        return `<table><tr><th>Date</th><th>Day And Timing</th><th>Status</th></tr>
          <tr><td>10-Nov-2026</td><td>09:50 - 11:30</td><td>On Duty</td></tr></table>`;
      }
      return "";
    },
  };

  const overview = await fetchOverview(client, "SEM2026");
  assert.equal(overview.ods.available, true);
  assert.equal(overview.ods.hours, 3);
  assert.equal(overview.ods.items.length, 2);

  const items = collectOdItems({
    attendance: [
      { code: "BCSE302L", title: "Database Management Systems" },
      { code: "BCSE302P", title: "Database Management Systems Lab" },
    ],
    overview,
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].date, "10-Nov-2026");
  assert.equal(items[0].courseTitle, "Database Management Systems Lab");
  assert.equal(items[0].hours, 2);
  assert.equal(items[1].date, "02-Nov-2026");
  assert.equal(items[1].courseTitle, "Database Management Systems");
  assert.equal(items[1].status, "On Duty (Seminar)");

  // Fallback derivation from attendanceHistory when ods.items is absent
  const derived = collectOdItems({
    attendance: [{ code: "BCSE302L", title: "Database Management Systems" }],
    overview: {
      ods: { available: true, hours: 1 },
      attendanceHistory: overview.attendanceHistory,
    },
  });
  assert.equal(derived.length, 2);
  assert.equal(derived[0].date, "10-Nov-2026");
});

test("findNextCourseClasses finds next 3 upcoming classes respecting time and projectCourseMiniSim defaults to ignore", () => {
  const timetable = {
    available: true,
    classes: [
      { day: "MON", code: "BCSE302L", type: "Theory", slot: "A1", start: "08:00", end: "08:50" },
      { day: "WED", code: "BCSE302L", type: "Theory", slot: "A1", start: "09:00", end: "09:50" },
      { day: "FRI", code: "BCSE302L", type: "Theory", slot: "TA1", start: "10:00", end: "10:50" },
      { day: "TUE", code: "BCSE302P", type: "Lab", slot: "L3+L4", start: "09:50", end: "11:30" },
    ],
  };
  const course = { code: "BCSE302L", type: "Theory", attended: 24, total: 32 };

  // Monday 2026-11-09 at 10:00 AM -> 08:00 Monday is skipped; next 3 are Wed Nov 11, Fri Nov 13, Mon Nov 16
  const next3 = findNextCourseClasses(course, timetable, null, {
    count: 3,
    today: "2026-11-09",
    nowMinutes: 10 * 60,
  });
  assert.deepEqual(
    next3.map((c) => c.date),
    ["2026-11-11", "2026-11-13", "2026-11-16"],
  );

  // Default all ignore -> unchanged 75.0%
  const base = projectCourseMiniSim(course, next3, {});
  assert.equal(base.hasChanges, false);
  assert.equal(base.attended, 24);
  assert.equal(base.total, 32);
  assert.equal(base.percent, 75);

  // Mark 2 present, 1 absent -> 26 / 35
  const simulated = projectCourseMiniSim(course, next3, {
    [next3[0].key]: "present",
    [next3[1].key]: "present",
    [next3[2].key]: "absent",
  });
  assert.equal(simulated.hasChanges, true);
  assert.equal(simulated.attended, 26);
  assert.equal(simulated.total, 35);
  assert.equal(simulated.diff < 0, true);
});

test("parseAttendanceDetailEndpoint discovers script URL and fetchOverview isolates failing or empty courses", async () => {
  const menuScriptHtml = `<script>
    function callStudentAttendanceDetailDisplay(semesterSubId, registerNumber, courseId, courseType) {
      var url = "/vtop/academics/common/StudentAttendanceDetailDisplay";
      ajaxCall(url, "semesterSubId=" + semesterSubId);
    }
  </script>`;
  assert.equal(
    parseAttendanceDetailEndpoint(menuScriptHtml),
    "academics/common/StudentAttendanceDetailDisplay",
  );

  const client = {
    authenticated: async (path, payload) => {
      if (path === "academics/common/StudentAttendance") return menuScriptHtml;
      if (path === "processViewStudentAttendance") {
        return `<table id="AttendanceDetailDataTable">
          <tr>
            <td>BCSE309L - Cryptography and Network Security - Theory Only</td>
            <td>CH2026270100100 - B1+TB1 - AB3-101</td>
            <td><a onclick="callStudentAttendanceDetailDisplay('CH20262701','24BRS1396','CH_BCSE309L_00100','TH')">View</a></td>
          </tr>
          <tr>
            <td>BCSE399J - Project - Lab Only</td>
            <td>CH2026270100200 - P1 - AB3-102</td>
            <td><a onclick="callStudentAttendanceDetailDisplay('CH20262701','24BRS1396','CH_BCSE399J_00100','LO')">View</a></td>
          </tr>
        </table>`;
      }
      if (path === "academics/common/StudentAttendanceDetailDisplay") {
        if (payload.courseId === "CH_BCSE309L_00100") {
          return `<table id="StudentAttendanceDetailDataTable">
            <tfoot><tr><td>Total</td><td>Present : 2</td></tr></tfoot>
            <tr><th>Date</th><th>Slot</th><th>Day / Time</th><th>Status</th></tr>
            <tr><td>02-12-2026</td><td>B1</td><td>WED / 08:55-09:45</td><td>Present</td></tr>
            <tr><td>04-12-2026</td><td>TB1</td><td>FRI / 09:50-10:40</td><td>Present</td></tr>
          </table>`;
        }
        return `<div class="alert">No Record(s) Found</div>`;
      }
      return "";
    },
  };

  const overview = await fetchOverview(client, "CH20262701");
  assert.equal(overview.attendanceHistory.available, true);
  assert.equal(
    overview.attendanceHistory.byCourse["BCSE309L::B1+TB1"].records.length,
    2,
  );
  assert.equal(
    overview.attendanceHistory.byCourse["BCSE399J::P1"].records.length,
    0,
  );
  assert.equal(overview.ods.available, true);
});

test("parseAttendanceDetails handles exact VTOP 'Yet to post.' modal and two-table Present detail modal", () => {
  const yetToPostHtml = `
    <table class="table">
      <tr>
        <th>Class Group</th><th>Course Detail</th><th>Class Detail</th>
        <th>Faculty Detail</th><th>Registered Date &amp; Time</th>
        <th>Attendance Date / Type</th><th>Attendance Status</th><th>Debar Status</th>
      </tr>
      <tr>
        <td>General (Semester)</td>
        <td>BSTS302P - Advanced Competitive Coding - II - Soft Skill</td>
        <td>CH2026270500091 - F1+TF1 - AB3-603</td>
        <td>FACE (APT) - ACAD</td>
        <td>31-10-2026 16:18:14</td>
        <td>01-11-2026 / Manual</td>
        <td>-</td>
        <td>-</td>
      </tr>
    </table>
    <p class="text-danger">Yet to post.</p>
  `;
  const emptyDetail = parseAttendanceDetails(yetToPostHtml);
  assert.equal(emptyDetail.entries, 0);
  assert.equal(emptyDetail.recorded, 0);
  assert.equal(emptyDetail.hours, 0);
  assert.deepEqual(emptyDetail.records, []);

  const postedHtml = `
    <table class="table">
      <tr>
        <th>Class Group</th><th>Course Detail</th><th>Class Detail</th>
        <th>Faculty Detail</th><th>Registered Date &amp; Time</th>
        <th>Attendance Date / Type</th><th>Attendance Status</th><th>Debar Status</th>
      </tr>
      <tr>
        <td>General (Semester)</td>
        <td>BCSE309L - Cryptography and Network Security - Theory Only</td>
        <td>CH2026270501865 - D1+TD1 - AB3 603</td>
        <td>KARTHIKA S K - SCOPE</td>
        <td>31-10-2026 16:05:51</td>
        <td>01-11-2026 / Biometric</td>
        <td>Present : 2 Absent : 0 Attended : 2 Total Class : 2 Percentage : 100%</td>
        <td>-</td>
      </tr>
    </table>
    <table class="table">
      <tr><th>Sl.No.</th><th>Date</th><th>Slot</th><th>Day / Time</th><th>Status</th></tr>
      <tr><td>1</td><td>03-12-2026</td><td>D1</td><td>THU / 08:00-08:50</td><td>Present</td></tr>
      <tr><td>2</td><td>02-12-2026</td><td>TD1</td><td>WED / 10:45-11:35</td><td>Present</td></tr>
    </table>
  `;
  const posted = parseAttendanceDetails(postedHtml);
  assert.equal(posted.recorded, 2);
  assert.equal(posted.entries, 0);
  assert.equal(posted.records[0].date, "03-12-2026");
  assert.equal(posted.records[0].slot, "D1");
  assert.equal(posted.records[1].date, "02-12-2026");
  assert.equal(posted.records[1].slot, "TD1");
});

test("fetchOverview sends each course's own courseId across multiple batches without leaking batch-0 payload", async () => {
  const courses = [
    { code: "BCSE305L", id: "ID_305", slot: "C1+TC1", date: "04-12-2026", rowSlot: "C1" },
    { code: "BCSE307L", id: "ID_307", slot: "B1+TB1", date: "03-12-2026", rowSlot: "B1" },
    { code: "BCSE308L", id: "ID_308", slot: "A1+TA1", date: "02-12-2026", rowSlot: "A1" },
    { code: "BCSE309L", id: "ID_309", slot: "D1+TD1", date: "03-12-2026", rowSlot: "D1" },
    { code: "BMGT103L", id: "ID_103", slot: "E1+TE1", date: "01-12-2026", rowSlot: "E1" },
  ];
  const client = {
    authenticated: async (path, payload) => {
      if (path === "processViewStudentAttendance") {
        return `<table id="AttendanceDetailDataTable">${courses
          .map(
            (c) => `<tr>
              <td>${c.code} - Course - Theory Only</td>
              <td>CH2026270500001 - ${c.slot} - AB3-101</td>
              <td><a onclick="callStudentAttendanceDetailDisplay('CH20262701','24BRS1382','${c.id}','TH')">View</a></td>
            </tr>`,
          )
          .join("")}</table>`;
      }
      if (path === "processViewAttendanceDetail") {
        const match = courses.find((c) => c.id === payload.courseId);
        return `<table>
          <tr><th>Date</th><th>Slot</th><th>Day / Time</th><th>Status</th></tr>
          <tr><td>${match.date}</td><td>${match.rowSlot}</td><td>FRI / 08:55-09:45</td><td>Present</td></tr>
          ${match.code === "BCSE309L" ? `<tr><td>02-12-2026</td><td>TD1</td><td>WED / 10:45-11:35</td><td>Present</td></tr>` : ""}
        </table>`;
      }
      return "";
    },
  };

  const overview = await fetchOverview(client, "CH20262701");
  assert.equal(overview.attendanceHistory.available, true);
  assert.equal(overview.attendanceHistory.byCourse["BCSE305L::C1+TC1"].records[0].slot, "C1");
  assert.equal(overview.attendanceHistory.byCourse["BCSE309L::D1+TD1"].records.length, 2);
  assert.equal(overview.attendanceHistory.byCourse["BCSE309L::D1+TD1"].records[0].slot, "D1");
  assert.equal(overview.attendanceHistory.byCourse["BMGT103L::E1+TE1"].records[0].slot, "E1");
});
