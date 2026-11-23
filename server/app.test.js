const test = require("node:test");
const assert = require("node:assert/strict");
const nodemailer = require("nodemailer");

process.env.ADMIN_PASSWORD = "test-password";
process.env.JWT_SECRET = "test-secret";
process.env.NODE_ENV = "test";

const db = require("./db");
const notifications = require("./notifications");

db.publishDueItems = async () => [];
db.listSections = async () => [{ id: "section-1", title: "Section" }];
db.listSubsections = async () => [{ id: "subsection-1", title: "Subsection" }];
db.listItems = async (_subsectionId, options = {}) =>
  options.includePrivate
    ? [{ id: "public-file" }, { id: "private-file", visibility: "private" }]
    : [{ id: "public-file" }];
db.getItem = async (_id, options = {}) =>
  options.includePrivate
    ? { id: "private-file", type: "pdf", visibility: "private" }
    : null;

let scheduledAt;
db.scheduleItem = async (id, publishAt) => {
  scheduledAt = publishAt;
  return { id, visibility: "private", scheduled_publish_at: publishAt };
};

const app = require("./app");

test("all notification emails use the Keep In Box brand", async (t) => {
  const envKeys = [
    "RESEND_API_KEY",
    "UPDATE_EMAIL_FROM",
    "DOWNLOAD_NOTIFICATION_EMAIL",
    "ZOHO_EMAIL",
    "ZOHO_APP_PASSWORD",
    "ZOHO_FROM",
  ];
  const previousEnv = Object.fromEntries(
    envKeys.map((key) => [key, process.env[key]])
  );
  const previousFetch = global.fetch;
  const previousCreateTransport = nodemailer.createTransport;
  const batches = [];
  const zohoMessages = [];

  t.after(() => {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    global.fetch = previousFetch;
    nodemailer.createTransport = previousCreateTransport;
  });

  process.env.RESEND_API_KEY = "test-key";
  process.env.UPDATE_EMAIL_FROM =
    "Resource Navigator <updates@example.com>";
  process.env.DOWNLOAD_NOTIFICATION_EMAIL = "owner@example.com";
  global.fetch = async (_url, options) => {
    batches.push(JSON.parse(options.body));
    return { ok: true, status: 200 };
  };

  const req = {
    protocol: "https",
    get: (name) => (name === "host" ? "keepinbox.example" : undefined),
    headers: {},
    body: { username: "Visitor" },
  };
  const notificationDb = {
    listActiveSubscribers: async () => [
      { email: "user@example.com", unsubscribe_token: "test-token" },
    ],
    getSubsection: async () => ({
      id: "subsection-1",
      section_id: "section-1",
      title: "Category",
    }),
    getSection: async () => ({ id: "section-1", title: "Section" }),
  };
  const item = {
    id: "item-1",
    title: "Sample PDF",
    type: "pdf",
    subsection_id: "subsection-1",
    original_name: "sample.pdf",
  };

  await notifications.sendNewItemNotification({
    db: notificationDb,
    req,
    item,
  });
  await notifications.sendDownloadNotification({
    db: notificationDb,
    req,
    item,
  });
  await notifications.sendAskUsNotification({
    req,
    name: "Test User",
    email: "user@example.com",
    message: "A question for the owner.",
  });

  const messages = batches.flat();
  assert.equal(messages.length, 3);
  for (const message of messages) {
    assert.equal(message.from, "Keep In Box <updates@example.com>");
    assert.match(message.subject, /Keep In Box/);
    assert.doesNotMatch(
      `${message.subject}\n${message.text}\n${message.html}`,
      /Resource Navigator/i
    );
  }

  process.env.RESEND_API_KEY = "";
  delete process.env.UPDATE_EMAIL_FROM;
  process.env.ZOHO_EMAIL = "account@example.com";
  process.env.ZOHO_APP_PASSWORD = "test-password";
  process.env.ZOHO_FROM = "Resource Navigator <zoho@example.com>";
  nodemailer.createTransport = () => ({
    sendMail: async (message) => zohoMessages.push(message),
    close: () => {},
  });

  await notifications.sendNewItemNotification({
    db: notificationDb,
    req,
    item,
  });
  await notifications.sendDownloadNotification({
    db: notificationDb,
    req,
    item,
  });
  await notifications.sendAskUsNotification({
    req,
    name: "Test User",
    email: "user@example.com",
    message: "A question for the owner.",
  });

  assert.equal(zohoMessages.length, 3);
  for (const message of zohoMessages) {
    assert.equal(message.from, "Keep In Box <zoho@example.com>");
  }
});

test("public navigation data is briefly CDN-cached", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const sections = await fetch(`${base}/api/sections`);
  assert.equal(
    sections.headers.get("cache-control"),
    "public, s-maxage=10, stale-while-revalidate=30"
  );
  assert.deepEqual(await sections.json(), [{ id: "section-1", title: "Section" }]);

  const subsections = await fetch(`${base}/api/sections/section-1/subsections`);
  assert.equal(
    subsections.headers.get("cache-control"),
    "public, s-maxage=10, stale-while-revalidate=30"
  );
  assert.deepEqual(await subsections.json(), [{ id: "subsection-1", title: "Subsection" }]);
});

test("public feed never exposes private files, including with an admin cookie", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const publicResponse = await fetch(`${base}/api/subsections/sub-1/items`, {
    headers: { cookie },
  });
  assert.equal(publicResponse.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await publicResponse.json(), [{ id: "public-file" }]);

  const privateItemResponse = await fetch(`${base}/api/items/private-file`, {
    headers: { cookie },
  });
  assert.equal(privateItemResponse.status, 404);

  const privateDownloadResponse = await fetch(`${base}/api/items/private-file/download`, {
    method: "POST",
    headers: { cookie },
  });
  assert.equal(privateDownloadResponse.status, 404);

  const adminResponse = await fetch(`${base}/api/admin/subsections/sub-1/items`, {
    headers: { cookie },
  });
  assert.deepEqual(await adminResponse.json(), [
    { id: "public-file" },
    { id: "private-file", visibility: "private" },
  ]);
});

test("admin can schedule a file for one minute", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const before = Date.now();

  const response = await fetch(`${base}/api/admin/items/private-file/schedule`, {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ minutes: 1 }),
  });

  assert.equal(response.status, 200);
  assert.ok(scheduledAt instanceof Date);
  assert.ok(scheduledAt.getTime() - before >= 59_000);
  assert.ok(scheduledAt.getTime() - before <= 61_000);
});

test("admin can create an mp4 video item with b2 provider", async (t) => {
  db.createItem = async (_subId, fields) => ({ id: "item-mp4", ...fields });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const response = await fetch(`${base}/api/admin/subsections/sub-1/items`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      title: "Demo Video",
      type: "mp4",
      provider: "b2",
      key: "test-key-123.mp4",
      original_name: "demo.mp4",
      visibility: "public",
    }),
  });

  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.type, "mp4");
  assert.equal(data.provider, "b2");
  assert.equal(data.key, "test-key-123.mp4");
});

test("ask-us form validates input and accepts valid submissions", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  // Invalid email
  const badEmail = await fetch(`${base}/api/ask-us`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Rohan",
      email: "not-an-email",
      message: "Hello there!",
    }),
  });
  assert.equal(badEmail.status, 400);

  // Short message
  const shortMsg = await fetch(`${base}/api/ask-us`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Rohan",
      email: "rohan@example.com",
      message: "Hi",
    }),
  });
  assert.equal(shortMsg.status, 400);

  // Valid submission (skips email send when credentials are not configured in test)
  const valid = await fetch(`${base}/api/ask-us`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Rohan Sharma",
      email: "rohan@example.com",
      message: "Could you please add more study materials in the physics section?",
    }),
  });
  assert.equal(valid.status, 200);
  const data = await valid.json();
  assert.equal(data.ok, true);
});
