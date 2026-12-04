import test from "node:test";
import assert from "node:assert/strict";
import {
  BIOMETRIC_STATUS_GUIDE,
  biometricStatusInfo,
  formatRelativeSyncTime,
  formatVtopBiometricDate,
} from "../src/biometric-utils.js";
import {
  biometricPagePath,
  extractBiometricSearch,
  fetchBiometricHistory,
  fetchBiometricRange,
  parseBiometricHistory,
} from "../lib/biometric.js";

test("formatVtopBiometricDate converts ISO, VTOP, and numeric dates cleanly", () => {
  assert.equal(formatVtopBiometricDate("2026-03-09"), "09-Mar-2026");
  assert.equal(formatVtopBiometricDate("09-mar-2026"), "09-Mar-2026");
  assert.equal(formatVtopBiometricDate("09/12/2026"), "09-Dec-2026");
  assert.equal(formatVtopBiometricDate("invalid"), null);

  const now = Date.UTC(2026, 11, 4, 8, 0, 0);
  assert.equal(formatRelativeSyncTime(now - 20_000, now), "Synced just now");
  assert.equal(formatRelativeSyncTime(now - 5 * 60_000, now), "Synced 5m ago");
  assert.equal(formatRelativeSyncTime(now - 2 * 3600_000, now), "Synced 2h ago");
  assert.equal(formatRelativeSyncTime(null, now), "");
});

test("biometricStatusInfo maps official manual statuses and falls back safely", () => {
  assert.equal(BIOMETRIC_STATUS_GUIDE.length, 7);
  const posted = biometricStatusInfo("Posted");
  assert.equal(posted.tone, "good");
  assert.equal(posted.contactFaculty, false);

  const late15 = biometricStatusInfo("Not Punched within first 15 minutes of the class");
  assert.equal(late15.label, "Delayed Punch");
  assert.equal(late15.tone, "warning");
  assert.equal(late15.contactFaculty, false);

  const outside = biometricStatusInfo("Punched outside Attendance Hours");
  assert.equal(outside.tone, "warning");
  assert.equal(outside.contactFaculty, true);

  const beforeFaculty = biometricStatusInfo("Student Punched Before Faculty Punched");
  assert.equal(beforeFaculty.label, "Early Punch");
  assert.equal(beforeFaculty.tone, "danger");
  assert.equal(beforeFaculty.contactFaculty, true);

  const custom = biometricStatusInfo("Unrecognized Code");
  assert.equal(custom.tone, "warning");
  assert.equal(custom.contactFaculty, true);
});

test("parseBiometricHistory and fetchBiometricHistory parse punch tables and handle pre-launch VTOP cleanly", async () => {
  const menuHtml = `<nav><a data-url="academics/common/BiometricInfo">Biometric Info</a></nav>`;
  assert.equal(biometricPagePath(menuHtml), "academics/common/BiometricInfo");

  const formHtml = `<div><h3>Biometric History</h3>
    <form action="academics/common/searchBiometricHistory">
      <input type="text" name="punchDate" placeholder="Date" />
      <button type="submit">Search</button>
    </form></div>`;
  assert.deepEqual(extractBiometricSearch(formHtml), {
    action: "academics/common/searchBiometricHistory",
    dateField: "punchDate",
  });

  const tableHtml = `<table>
    <tr><th>Sl.No</th><th>Venue</th><th>Punch Time</th><th>Status</th></tr>
    <tr><td>1</td><td>AB2-707</td><td>09-Mar-2026 07:54:08</td><td>Punched outside Attendance Hours</td></tr>
    <tr><td>2</td><td>AB2-707</td><td>09-Mar-2026 08:00:23</td><td>Posted</td></tr>
  </table>`;
  assert.deepEqual(parseBiometricHistory(tableHtml), {
    available: true,
    records: [
      {
        slNo: "1",
        venue: "AB2-707",
        punchTime: "09-Mar-2026 07:54:08",
        status: "Punched outside Attendance Hours",
      },
      {
        slNo: "2",
        venue: "AB2-707",
        punchTime: "09-Mar-2026 08:00:23",
        status: "Posted",
      },
    ],
  });

  const client = {
    authenticated: async (path) => {
      if (path === "content") return menuHtml;
      if (path === "academics/common/BiometricInfo") return formHtml;
      if (path === "academics/common/searchBiometricHistory") return tableHtml;
      return "";
    },
  };
  const live = await fetchBiometricHistory(client, "2026-03-09");
  assert.equal(live.available, true);
  assert.equal(live.records.length, 2);
  assert.equal(live.date, "09-Mar-2026");

  const range = await fetchBiometricRange(client, ["2026-03-08", "2026-03-09"]);
  assert.equal(range.available, true);
  assert.equal(range.sourcePath, "academics/common/searchBiometricHistory");
  assert.equal(range.days["2026-03-09"].records.length, 2);

  const inactiveClient = {
    authenticated: async () => "<p>Page not enabled yet</p>",
  };
  const inactive = await fetchBiometricHistory(inactiveClient, "2026-12-01");
  assert.equal(inactive.available, false);
  assert.equal(inactive.notStartedYet, true);
  assert.deepEqual(inactive.records, []);
});

test("biometric handles onclick links and VTOP script ajaxCall search endpoints", async () => {
  const onclickMenu = `<nav><a href="#" onclick="loadmydiv('academics/common/BiometricInfo')">Biometric Info</a></nav>`;
  assert.equal(biometricPagePath(onclickMenu), "academics/common/BiometricInfo");

  const ajaxFormHtml = `<div><h3>Biometric History</h3>
    <input type="text" id="fromDate" placeholder="dd-MMM-yyyy" />
    <button type="button" onclick="getBioData()">Search</button>
    <script>
      function getBioData() {
        var params = "searchDate=" + $("#fromDate").val();
        ajaxCall("/vtop/academics/common/biometricPunchList", params);
      }
    </script></div>`;

  const rowHtml = `<table>
    <tr><th>SLNo</th><th>Venue</th><th>Punch Time</th><th>Status</th></tr>
    <tr><td>1</td><td>AB3-603</td><td>03-Dec-2026 10:48:12</td><td>Posted</td></tr>
  </table>`;
  const emptyHtml = `<p>No data available</p>`;

  let contentCalls = 0;
  const calledPaths = [];
  const client = {
    authenticated: async (path, payload) => {
      calledPaths.push(path);
      if (path === "content") {
        contentCalls++;
        return onclickMenu;
      }
      if (path === "academics/common/BiometricInfo") return ajaxFormHtml;
      if (path === "academics/common/biometricPunchList") {
        return payload.searchDate === "03-Dec-2026" ? rowHtml : emptyHtml;
      }
      return "";
    },
  };

  const res = await fetchBiometricRange(client, ["2026-12-02", "2026-12-03"]);
  assert.equal(res.available, true);
  assert.equal(contentCalls, 0);
  assert.equal(res.sourcePath, "academics/common/biometricPunchList");
  assert.equal(res.days["2026-12-03"].records.length, 1);
  assert.equal(res.days["2026-12-03"].records[0].status, "Posted");
  assert.deepEqual(res.days["2026-12-02"].records, []);
  assert.ok(calledPaths.includes("academics/common/biometricPunchList"));
});
