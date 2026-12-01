import test from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler, ADMIN_PIN } from "../api/admin.js";

const response = () => ({
  statusCode: 200,
  headers: {},
  setHeader(k, v) {
    this.headers[k] = v;
  },
  end(body) {
    this.body = body ? JSON.parse(body) : null;
  },
});

const req = (body, method = "POST") => ({
  method,
  headers: { host: "localhost", "content-type": "application/json" },
  socket: { remoteAddress: "127.0.0.1" },
  body,
});

test("admin API rejects non-POST and invalid pins", async () => {
  const store = new Map();
  const handler = createAdminHandler(store);

  // Method not allowed
  const getRes = response();
  await handler(req({}, "GET"), getRes);
  assert.equal(getRes.statusCode, 405);

  // Invalid PIN
  const unauthRes = response();
  await handler(req({ action: "list", pin: "wrong-pin" }), unauthRes);
  assert.equal(unauthRes.statusCode, 403);
});

test("admin API records pings, tracks regNo and login count, and exports full roster on valid PIN", async () => {
  const store = new Map();
  const handler = createAdminHandler(store);

  // Ping 1: Aditya Sharma with regNo
  const pingRes1 = response();
  await handler(
    req({ action: "ping", name: "Aditya Sharma", regNo: "24BCE1042" }),
    pingRes1,
  );
  assert.equal(pingRes1.statusCode, 200);
  assert.equal(pingRes1.body.ok, true);

  // Ping 2: Kailash with regNo
  const pingRes2 = response();
  await handler(
    req({ action: "ping", name: "KAILASH P", regNo: "24BCE1001", isApp: true }),
    pingRes2,
  );
  assert.equal(pingRes2.statusCode, 200);

  // Ping 3: Kailash logs in a second time (loginCount increment check)
  const pingRes3 = response();
  await handler(
    req({ action: "ping", name: "KAILASH P", regNo: "24BCE1001", isApp: true }),
    pingRes3,
  );
  assert.equal(pingRes3.statusCode, 200);

  // List with valid PIN
  const listRes = response();
  await handler(req({ action: "list", pin: ADMIN_PIN }), listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.success, true);
  assert.equal(listRes.body.total, 2);
  assert.equal(listRes.body.activeToday, 2);
  assert.equal(listRes.body.totalLogins, 3);

  const kailash = listRes.body.users.find((u) => u.regNo === "24BCE1001");
  assert.ok(kailash);
  assert.equal(kailash.loginCount, 2);
  assert.equal(kailash.platform, "Android App");

  // Export action
  const exportRes = response();
  await handler(req({ action: "export", pin: ADMIN_PIN }), exportRes);
  assert.equal(exportRes.statusCode, 200);
  assert.equal(exportRes.body.total, 2);
  assert.ok(Array.isArray(exportRes.body.users));

  // Check privacy: no credentials stored
  for (const user of listRes.body.users) {
    assert.ok(user.name);
    assert.ok(user.lastActive);
    assert.equal(user.password, undefined);
    assert.equal(user.credentials, undefined);
  }

  // Clear with valid PIN
  const clearRes = response();
  await handler(req({ action: "clear", pin: ADMIN_PIN }), clearRes);
  assert.equal(clearRes.statusCode, 200);
  assert.equal(clearRes.body.count, 0);
});

test("admin API ignores numeric IDs, raw usernames, and invalid registration numbers", async () => {
  const store = new Map();
  const handler = createAdminHandler(store);

  const rejectedPayloads = [
    { action: "ping", name: "8148846124", regNo: "8148846124" },
    { action: "ping", name: "KAILASH1382", regNo: "KAILASH1382" },
    { action: "ping", name: "Student", regNo: "24BRS1382" },
    { action: "ping", name: "24BRS1382", regNo: "24BRS1382" },
    { action: "ping", name: "Old Student", regNo: "19BCE1001" },
  ];

  for (const payload of rejectedPayloads) {
    const res = response();
    await handler(req(payload), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.ignored, true);
  }

  const validRes = response();
  await handler(
    req({ action: "ping", name: "DIVYESH SADHASIVAM", regNo: "25BAI1252" }),
    validRes,
  );
  assert.equal(validRes.body.ok, true);

  const listRes = response();
  await handler(req({ action: "list", pin: ADMIN_PIN }), listRes);
  assert.equal(listRes.body.total, 1);
  assert.equal(listRes.body.users[0].regNo, "25BAI1252");
  assert.equal(listRes.body.users[0].name, "DIVYESH SADHASIVAM");
});
