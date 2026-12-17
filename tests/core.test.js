import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  attendancePlan,
  overallAttendance,
  weightedMarks,
} from "../src/calc.js";
import { sealSession, unsealSession } from "../lib/session.js";
import { parseAttendance, parseMarks, parseSemesters } from "../lib/parsers.js";
process.env.SESSION_SECRET = randomBytes(32).toString("base64");
test("attendance boundaries and exact 75% threshold", () => {
  assert.equal(attendancePlan(24, 32).skip, 0);
  assert.equal(attendancePlan(24, 28).skip, 4);
  assert.equal(attendancePlan(22, 30).attend, 2);
  assert.equal(attendancePlan(0, 0).percent, null);
  assert.throws(() => attendancePlan(6, 5));
  assert.ok(
    Math.abs(
      overallAttendance([
        { attended: 10, total: 10 },
        { attended: 1, total: 10 },
      ]).percent - 55,
    ) < 1e-9,
  );
});
test("calculator plans remain safe across thousands of count combinations", () => {
  for (let total = 1; total < 90; total++)
    for (let attended = 0; attended <= total; attended++)
      for (const target of [75, 80, 85, 90]) {
        const p = attendancePlan(attended, total, target);
        if (p.attend) {
          assert.ok(
            ((attended + p.attend) / (total + p.attend)) * 100 >= target - 1e-9,
          );
          assert.ok(
            ((attended + p.attend - 1) / (total + p.attend - 1)) * 100 < target,
          );
        } else {
          assert.ok((attended / (total + p.skip)) * 100 >= target - 1e-9);
          assert.ok((attended / (total + p.skip + 1)) * 100 < target);
        }
      }
});
test("session token authenticates, expires, and rejects tampering", () => {
  const token = sealSession(
    { csrf: "secret-csrf", cookies: { cookies: [] } },
    1000,
  );
  assert.equal(unsealSession(token, 2000).csrf, "secret-csrf");
  assert.ok(!token.includes("secret-csrf"));
  assert.throws(() => unsealSession(token, 301000), {
    code: "SESSION_EXPIRED",
  });
  const authToken = sealSession(
    { authorizedID: "23BCE1042", csrf: "auth-csrf", cookies: { cookies: [] } },
    1000,
  );
  assert.equal(unsealSession(authToken, 20 * 60 * 1000).authorizedID, "23BCE1042");
  assert.throws(() => unsealSession(authToken, 26 * 60 * 1000), {
    code: "SESSION_EXPIRED",
  });
  const raw = Buffer.from(token, "base64url");
  raw[35] ^= 1;
  assert.throws(() => unsealSession(raw.toString("base64url"), 2000), {
    code: "SESSION_EXPIRED",
  });
});
test("attendance columns can be reordered, with the percentage recomputed", () => {
  const result = parseAttendance(
    '<table id="getStudentDetails"><tr><th>Total Classes</th><th>Course Title</th><th>Course Code</th><th>Attended Classes</th><th>Course Type</th></tr><tr><td>28</td><td>Data Structures</td><td>BCSE202L</td><td>24</td><td>Theory</td></tr></table>',
  );
  assert.deepEqual(result[0], {
    code: "BCSE202L",
    title: "Data Structures",
    type: "Theory",
    slot: "",
    total: 28,
    attended: 24,
    percent: 85.7,
  });
  assert.throws(() => parseAttendance("<html>Maintenance underway</html>"), {
    code: "PARSE_ERROR",
  });
  assert.deepEqual(parseAttendance("<p>No data found</p>"), []);
  assert.deepEqual(parseAttendance("<p>Attendance details not available</p>"), []);
  const zeroClasses = parseAttendance(
    '<table id="getStudentDetails"><tr><th>Course Code</th><th>Course Title</th><th>Attended Classes</th><th>Total Classes</th></tr><tr><td>BCSE202L</td><td>Data Structures</td><td>0</td><td>0</td></tr></table>',
  );
  assert.equal(zeroClasses[0].attended, 0);
  assert.equal(zeroClasses[0].total, 0);
  assert.equal(zeroClasses[0].percent, 0);
  const redesigned = parseAttendance(`
    <table id="AttendanceDetailDataTable">
      <tr><th>Sl.No.</th><th>Class Group</th><th>Course Detail</th><th>Class Detail</th><th>Faculty Detail</th><th>Attended Classes/Days</th><th>Total Classes</th><th>Attendance Percentage</th></tr>
      <tr><td>1</td><td>General (Semester)</td><td>BCSE204L - Design and Analysis of Algorithms - Theory Only</td><td>CH2026270100860 - A1+TA1 - AB3-604</td><td>FACULTY - SCOPE</td><td>32</td><td>41</td><td>79%</td></tr>
      <tr><td>2</td><td>General (Semester)</td><td>BCSE305L - Embedded Systems - Theory Only</td><td>CH2026270502797 - C1+TC1 - AB3-605</td><td>FACULTY - SENSE</td><td>-</td><td>-</td><td>-</td></tr>
    </table>
  `);
  assert.deepEqual(redesigned, [
    {
      code: "BCSE204L",
      title: "Design and Analysis of Algorithms",
      type: "Theory Only",
      slot: "A1+TA1",
      attended: 32,
      total: 41,
      percent: 78,
    },
    {
      code: "BCSE305L",
      title: "Embedded Systems",
      type: "Theory Only",
      slot: "C1+TC1",
      attended: 0,
      total: 0,
      percent: 0,
    },
  ]);
});
test("nested marks keep missing scores distinct from a real zero", () => {
  const result = parseMarks(
    '<div id="fixedTableContainer"><table><tr><td>Course Code</td><td>Course Title</td><td>Course Type</td></tr><tr><td>BCSE202L</td><td>Data Structures</td><td>Theory</td></tr><tr><td colspan="3"><table><tr><td>Title</td><td>Max. Marks</td><td>Scored Marks</td><td>Weightage %</td><td>Weightage Marks</td></tr><tr><td>CAT-1</td><td>50</td><td>0</td><td>15</td><td>0</td></tr><tr><td>FAT</td><td>100</td><td>-</td><td>40</td><td>-</td></tr></table></td></tr></table></div>',
  );
  assert.equal(result[0].components[0].scored, 0);
  assert.equal(result[0].components[1].scored, null);
  assert.deepEqual(weightedMarks(result[0].components), {
    scored: 0,
    outOf: 15,
  });
  assert.throws(() => parseMarks("<html>Unexpected response</html>"), {
    code: "PARSE_ERROR",
  });
});
test("semester parser excludes unrelated dropdowns and placeholder values", () => {
  assert.deepEqual(
    parseSemesters(
      '<select id="semesterSubId"><option value="">Choose</option><option value="0">Select</option><option value="CH2026001">Fall 2026</option></select><select><option value="x">Not a semester</option></select>',
    ),
    [{ id: "CH2026001", name: "Fall 2026" }],
  );
});

test("VtopClient.semesters appends archived marks-backed semesters without un-enrolled tracks and fetches marks cleanly", async () => {
  const { VtopClient, sortSemestersNewestFirst } = await import("../lib/vtop.js");
  const marksTable = (code) => `
    <div id="fixedTableContainer">
      <table>
        <tr><th>Course Code</th><th>Course Title</th><th>Course Type</th></tr>
        <tr><td>${code}</td><td>Sample Course</td><td>Theory Only</td></tr>
        <tr><td colspan="3"><table><tr><th>Component</th><th>Max</th><th>Scored</th></tr><tr><td>CAT1</td><td>50</td><td>45</td></tr></table></td></tr>
      </table>
    </div>
  `;
  const calls = [];
  const client = new VtopClient({ authorizedID: "24BRS1382", csrf: "tok" });
  client.authenticated = async (path, payload = {}) => {
    calls.push([path, payload.semesterSubId || ""]);
    if (path === "academics/common/StudentTimeTableChn") {
      return `<select id="semesterSubId">
        <option value="WIN26">Winter Semester 2026-27</option>
        <option value="WIN25">Winter Semester 2025-26</option>
        <option value="FALL25">Fall Semester 2025-26</option>
      </select>`;
    }
    if (path === "examinations/StudentMarkView") {
      return `<select id="semesterSubId">
        <option value="WIN26">Winter Semester 2026-27</option>
        <option value="FALL_IND26">Fall Semester (Industry) 2026-27</option>
        <option value="FALL26">Fall Semester 2026-27</option>
        <option value="LLM25">Winter Semester LLM 2025-26</option>
        <option value="SUM25">Summer Semester 2025-26</option>
      </select>`;
    }
    if (path === "examinations/doStudentMarkView") {
      return payload.semesterSubId === "FALL26"
        ? marksTable("BCSE302L")
        : "<p>No records found</p>";
    }
    if (path === "academics/common/StudentAttendance") return "";
    if (path === "processViewStudentAttendance") {
      throw new Error("Unavailable for archived semester");
    }
    return "";
  };

  const sems = await client.semesters();
  assert.deepEqual(sems, [
    { id: "WIN26", name: "Winter Semester 2026-27" },
    { id: "FALL26", name: "Fall Semester 2026-27" },
    { id: "WIN25", name: "Winter Semester 2025-26" },
    { id: "FALL25", name: "Fall Semester 2025-26" },
  ]);

  assert.deepEqual(
    sortSemestersNewestFirst([
      { id: "1", name: "Winter Semester 2026-27" },
      { id: "2", name: "Fall Semester 2024-25" },
      { id: "3", name: "Summer Semester 2025-26" },
      { id: "4", name: "Fall Semester 2026-27" },
      { id: "5", name: "Winter Semester 2025-26" },
    ]).map((s) => s.id),
    ["1", "4", "3", "5", "2"],
  );

  const fastCheck = await client.semesters({ targetSemesterId: "WIN26" });
  assert.equal(fastCheck[0].id, "WIN26");

  const data = await client.fetchData(sems[1], () => {});
  assert.deepEqual(data.attendance, []);
  assert.equal(data.marks.length, 1);
  assert.equal(data.marks[0].code, "BCSE302L");
});
