const test = require("node:test");
const assert = require("node:assert/strict");
const nodemailer = require("nodemailer");

process.env.ADMIN_PASSWORD = "test-password";
process.env.JWT_SECRET = "test-secret";
process.env.NODE_ENV = "test";

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const { createUserToken } = require("./userAuth");
const visitorCookie = `kib_user=${createUserToken({
  name: "Riya Sharma",
  email: "riya@example.com",
  method: "google",
})}`;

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

// Storage: fake credentials are enough because presigning is a local
// computation; the calls that would reach the network are stubbed.
process.env.R2_ACCOUNT_ID = "test-account";
process.env.R2_ACCESS_KEY_ID = "test-r2-key";
process.env.R2_SECRET_ACCESS_KEY = "test-r2-secret";
process.env.R2_BUCKET_NAME = "test-bucket";
process.env.B2_ENDPOINT = "https://s3.us-east-005.backblazeb2.com";
process.env.B2_REGION = "us-east-005";
process.env.B2_BUCKET_NAME = "legacy-bucket";
process.env.B2_KEY_ID = "test-b2-key";
process.env.B2_APPLICATION_KEY = "test-b2-secret";

const r2 = require("./r2");
const b2 = require("./b2");
const realR2Usage = r2.getR2Usage;
const realB2Usage = b2.getB2Usage;
const r2Objects = new Map([["1700000000000-abcd1234-demo.mp4", { size: 1536 }]]);
const deletedR2Keys = [];
const deletedB2Keys = [];
let b2UsageUnavailable = false;
r2.headR2File = async (key) => r2Objects.get(key) || null;
r2.deleteR2File = async (key) => deletedR2Keys.push(key);
b2.deleteB2File = async (key) => deletedB2Keys.push(key);
b2.headB2File = async (key) => (key === "old-notes.pdf" ? { size: 4096 } : key === "new-b2-file.mp4" ? { size: 8192 } : null);
r2.getR2Usage = async () => ({ usedBytes: 2e9, objectCount: 12 });
b2.getB2Usage = async () => {
  if (b2UsageUnavailable) throw new Error("test list denied");
  return { usedBytes: 12e9, objectCount: 30 };
};

const app = require("./app");

async function adminCookie(base) {
  const login = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  return login.headers.get("set-cookie").split(";")[0];
}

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
    // Whatever the request claims, the alert must use the signed-in account.
    body: { username: "Typed Name", name: "Typed Name" },
  };
  const user = { name: "Riya Sharma", email: "riya@example.com", method: "google" };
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
    user,
  });
  await notifications.sendAskUsNotification({
    req,
    name: "Test User",
    email: "user@example.com",
    message: "A question for the owner.",
  });

  const messages = batches.flat();
  assert.equal(messages.length, 3);
  const alert = messages.find((message) => /Download alert/.test(message.subject));
  assert.match(alert.text, /Visitor name: Riya Sharma/);
  assert.match(alert.text, /Visitor email: riya@example\.com/);
  assert.match(alert.text, /Signed in with: Google account/);
  assert.match(alert.html, /Riya Sharma/);
  assert.doesNotMatch(alert.text + alert.html, /Typed Name|username/i);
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
    user,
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
    headers: { cookie: visitorCookie },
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

test("scheduled files can only be opened by an authenticated admin", async (t) => {
  const previousGetItem = db.getItem;
  db.getItem = async (id, options = {}) =>
    id === "scheduled-video" && options.includePrivate
      ? {
          id,
          type: "mp4",
          visibility: "private",
          storage: "r2",
          key: "1700000000000-abcd1234-demo.mp4",
        }
      : null;
  t.after(() => {
    db.getItem = previousGetItem;
  });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const publicPreview = await fetch(`${base}/api/items/scheduled-video/open`, {
    redirect: "manual",
  });
  assert.equal(publicPreview.status, 404);

  const adminPreviewWithoutAuth = await fetch(
    `${base}/api/admin/items/scheduled-video/open`,
    { redirect: "manual" }
  );
  assert.equal(adminPreviewWithoutAuth.status, 401);

  const cookie = await adminCookie(base);
  const adminPreview = await fetch(`${base}/api/admin/items/scheduled-video/open`, {
    headers: { cookie },
    redirect: "manual",
  });
  assert.equal(adminPreview.status, 302);
  assert.equal(adminPreview.headers.get("cache-control"), "private, no-store");
  assert.match(new URL(adminPreview.headers.get("location")).pathname, /demo\.mp4$/);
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

test("R2 presign needs admin auth and returns a unique safe key", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({ filename: "My Notes (final).pdf", contentType: "application/pdf" });

  const anonymous = await fetch(`${base}/api/admin/r2/presign`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  assert.equal(anonymous.status, 401);

  const cookie = await adminCookie(base);
  const response = await fetch(`${base}/api/admin/r2/presign`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body,
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.key, /^\d{13}-[A-Za-z0-9_-]{8}-My_Notes_final_\.pdf$/);
  const uploadUrl = new URL(data.uploadUrl);
  assert.equal(uploadUrl.host, "test-account.r2.cloudflarestorage.com");
  assert.equal(uploadUrl.pathname, `/test-bucket/${data.key}`);
  assert.equal(uploadUrl.searchParams.get("X-Amz-Expires"), "3600");
  // A browser PUT cannot send SDK checksum parameters.
  assert.equal(uploadUrl.search.includes("checksum"), false);

  // The old direct B2 and Blob routes remain gone; selected-provider uploads
  // use the new shared endpoint instead.
  for (const path of ["/api/admin/b2/presign", "/api/admin/blob/token"]) {
    const removed = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body,
    });
    assert.equal(removed.status, 404);
  }
});

test("selected provider presigns only the requested bucket", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = await adminCookie(base);
  const presign = (storage, auth = true) => fetch(`${base}/api/admin/storage/presign`, {
    method: "POST", headers: { ...(auth ? { cookie } : {}), "content-type": "application/json" },
    body: JSON.stringify({ storage, filename: "notes.pdf", contentType: "application/pdf" }),
  });
  assert.equal((await presign("b2", false)).status, 401);
  assert.equal((await presign("unknown")).status, 400);
  assert.equal((await presign(["b2"])).status, 400);
  for (const storage of ["r2", "b2"]) {
    const response = await presign(storage);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.storage, storage);
    const url = new URL(data.uploadUrl);
    assert.match(url.host, storage === "r2" ? /r2\.cloudflarestorage\.com$/ : /backblazeb2\.com$/);
    assert.match(`${url.host}${url.pathname}`, storage === "r2" ? /test-bucket/ : /legacy-bucket/);
    assert.equal(url.search.includes("checksum"), false);
  }
});

test("admin storage usage shows separate budgets and never treats an error as empty storage", async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoint = `${base}/api/admin/storage/usage`;
  assert.equal((await fetch(endpoint)).status, 401);
  const cookie = await adminCookie(base);
  const response = await fetch(endpoint, { headers: { cookie } });
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { providers } = await response.json();
  assert.equal(providers[0].usedBytes, 2e9);
  assert.equal(providers[0].remainingBytes, 8e9);
  assert.equal(providers[1].usedBytes, 12e9);
  assert.equal(providers[1].remainingBytes, 0);
  b2UsageUnavailable = true;
  t.after(() => { b2UsageUnavailable = false; });
  const failed = (await (await fetch(endpoint, { headers: { cookie } })).json()).providers;
  assert.equal(failed[0].status, "ok");
  assert.equal(failed[1].status, "unavailable");
  assert.equal(failed[1].remainingBytes, null);
});

test("bucket usage scans all pages, including retained B2 versions", async (t) => {
  const { S3Client, ListObjectsV2Command, ListObjectVersionsCommand } = require("@aws-sdk/client-s3");
  const previousSend = S3Client.prototype.send;
  t.after(() => { S3Client.prototype.send = previousSend; });
  S3Client.prototype.send = async (command) => {
    if (command instanceof ListObjectsV2Command) {
      if (!command.input.ContinuationToken) return { Contents: [{ Size: 10 }, { Size: 20 }], IsTruncated: true, NextContinuationToken: "second" };
      assert.equal(command.input.ContinuationToken, "second");
      return { Contents: [{ Size: 30 }], IsTruncated: false };
    }
    assert.ok(command instanceof ListObjectVersionsCommand);
    if (!command.input.KeyMarker) return { Versions: [{ Size: 100 }], DeleteMarkers: [{ Key: "old" }], IsTruncated: true, NextKeyMarker: "file", NextVersionIdMarker: "v1" };
    assert.equal(command.input.KeyMarker, "file");
    assert.equal(command.input.VersionIdMarker, "v1");
    return { Versions: [{ Size: 200 }, { Size: 300 }], IsTruncated: false };
  };
  assert.deepEqual(await realR2Usage(), { usedBytes: 60, objectCount: 3 });
  assert.deepEqual(await realB2Usage(), { usedBytes: 600, objectCount: 3 });
});

test("new file items are stored in their selected provider only", async (t) => {
  db.createItem = async (_subId, fields) => ({ id: "item-mp4", ...fields });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = await adminCookie(base);
  const create = (body) =>
    fetch(`${base}/api/admin/subsections/sub-1/items`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ title: "Demo Video", type: "mp4", visibility: "private", ...body }),
    });

  const response = await create({
    storage: "r2",
    key: "1700000000000-abcd1234-demo.mp4",
    original_name: "demo.mp4",
  });
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.type, "mp4");
  assert.equal(data.storage, "r2");
  assert.equal(data.key, "1700000000000-abcd1234-demo.mp4");
  assert.equal(data.size, 1536);
  assert.equal(data.file_url, undefined);

  const viaB2 = await create({ storage: "b2", key: "new-b2-file.mp4" });
  assert.equal(viaB2.status, 201);
  const b2Data = await viaB2.json();
  assert.equal(b2Data.storage, "b2");
  assert.equal(b2Data.provider, "b2");
  assert.equal(b2Data.size, 8192);
  assert.equal((await create({ storage: "r2", key: "new-b2-file.mp4" })).status, 400);
  assert.equal((await create({ storage: "b2", key: "1700000000000-abcd1234-demo.mp4" })).status, 400);
  // Cloudinary and Vercel Blob remain legacy-only.
  const viaUrl = await create({ provider: "cloudinary", file_url: "https://res.cloudinary.com/x/a.mp4" });
  assert.equal(viaUrl.status, 400);

  // The upload must really be in the bucket.
  const missing = await create({ storage: "r2", key: "1700000000000-abcd1234-missing.mp4" });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /not found in Cloudflare R2/);
});

test("open redirects by storage and is never cached", async (t) => {
  const items = {
    "r2-item": { id: "r2-item", type: "pdf", storage: "r2", key: "1-a-notes.pdf", original_name: "My notes.pdf" },
    "b2-item": { id: "b2-item", type: "pdf", provider: "b2", key: "old-notes.pdf", original_name: "old.pdf" },
    "cloud-item": {
      id: "cloud-item",
      type: "img",
      provider: "cloudinary",
      file_url: "https://res.cloudinary.com/demo/image/upload/a.png",
      download_url: "https://res.cloudinary.com/demo/image/upload/fl_attachment/a.png",
    },
    "blob-item": { id: "blob-item", type: "pdf", file_url: "https://x.public.blob.vercel-storage.com/a.pdf" },
    "link-item": { id: "link-item", type: "link", url: "https://example.com" },
  };
  const previousGetItem = db.getItem;
  db.getItem = async (id) => items[id] || null;
  t.after(() => {
    db.getItem = previousGetItem;
  });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const open = async (path) => {
    // The route now gates on Referer (own-page requests only); simulate a
    // normal visit from the item viewer.
    const response = await fetch(`${base}/api/items/${path}`, {
      redirect: "manual",
      headers: { referer: `${base}/item/whatever` },
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  };

  const r2View = await open("r2-item/open");
  assert.equal(r2View.status, 302);
  const r2ViewUrl = new URL(r2View.headers.get("location"));
  assert.equal(r2ViewUrl.host, "test-account.r2.cloudflarestorage.com");
  assert.equal(r2ViewUrl.pathname, "/test-bucket/1-a-notes.pdf");
  assert.match(r2ViewUrl.searchParams.get("response-content-disposition"), /^inline; filename="My notes\.pdf"/);
  assert.equal(r2ViewUrl.searchParams.get("response-content-type"), "application/pdf");

  // Old ?download=1 links lead to the download route, which needs sign-in.
  const oldLink = await open("r2-item/open?download=1");
  assert.equal(oldLink.headers.get("location"), "/api/items/r2-item/download");
  const download = (id, headers = { cookie: visitorCookie }) =>
    fetch(`${base}/api/items/${id}/download`, { redirect: "manual", headers });
  const refused = await download("r2-item", {});
  assert.equal(refused.status, 401);
  assert.equal(refused.headers.get("location"), null);
  assert.match(await refused.text(), /sign in/i);

  const r2Download = await download("r2-item");
  assert.match(
    new URL(r2Download.headers.get("location")).searchParams.get("response-content-disposition"),
    /^attachment; filename="My notes\.pdf"/
  );

  const b2View = await open("b2-item/open");
  assert.equal(b2View.status, 302);
  const b2Url = new URL(b2View.headers.get("location"));
  assert.match(b2Url.host, /backblazeb2\.com$/);
  assert.match(b2Url.pathname, /old-notes\.pdf$/);
  const b2Download = await download("b2-item");
  assert.match(
    new URL(b2Download.headers.get("location")).searchParams.get("response-content-disposition"),
    /^attachment/
  );

  const cloudView = await open("cloud-item/open");
  assert.equal(cloudView.headers.get("location"), items["cloud-item"].file_url);
  const cloudDownload = await download("cloud-item");
  assert.equal(cloudDownload.headers.get("location"), items["cloud-item"].download_url);

  const blobView = await open("blob-item/open");
  assert.equal(blobView.headers.get("location"), items["blob-item"].file_url);

  assert.equal((await open("link-item/open")).status, 404);
  assert.equal((await open("missing/open")).status, 404);

  // A direct hit with no Referer (pasted link, typed URL, shared elsewhere)
  // gets the "go back and use Download" page instead of the real file.
  const direct = await fetch(`${base}/api/items/r2-item/open`, { redirect: "manual" });
  assert.equal(direct.status, 403);
  assert.match(direct.headers.get("content-type") || "", /text\/html/);
  assert.match(await direct.text(), /go back/i);

  const wrongOrigin = await fetch(`${base}/api/items/r2-item/open`, {
    redirect: "manual",
    headers: { referer: "https://evil.example.com/stolen" },
  });
  assert.equal(wrongOrigin.status, 403);

  // The PDF viewer asks for the signed address as JSON so it can fetch byte
  // ranges itself. Same gate, and view URLs are stable within a window so
  // the browser cache can reuse what it already downloaded.
  const viewUrl = async (id, headers = { referer: `${base}/item/${id}` }) =>
    fetch(`${base}/api/items/${id}/view-url`, { headers });
  const r2Json = await viewUrl("r2-item");
  assert.equal(r2Json.status, 200);
  assert.equal(r2Json.headers.get("cache-control"), "private, no-store");
  const r2Body = await r2Json.json();
  assert.equal(new URL(r2Body.url).host, "test-account.r2.cloudflarestorage.com");
  assert.match(new URL(r2Body.url).searchParams.get("response-content-disposition"), /^inline/);
  assert.equal((await (await viewUrl("r2-item")).json()).url, r2Body.url);
  assert.equal(r2Body.url, (await open("r2-item/open")).headers.get("location"));
  assert.match((await (await viewUrl("b2-item")).json()).url, /backblazeb2\.com/);
  assert.equal((await (await viewUrl("blob-item")).json()).url, items["blob-item"].file_url);
  assert.equal((await viewUrl("link-item")).status, 404);
  assert.equal((await viewUrl("r2-item", {})).status, 403);

  // A video opened as its own page is refused; the player still gets it.
  items["video-item"] = { id: "video-item", type: "mp4", storage: "r2", key: "1-v.mp4" };
  const { get } = require("node:http");
  const navigated = await new Promise((resolve) =>
    get(`${base}/api/items/video-item/open`, { headers: { "sec-fetch-mode": "navigate" } }, resolve)
  );
  navigated.resume();
  assert.equal(navigated.statusCode, 403);
  assert.equal((await open("video-item/open")).status, 302);

  // Permanent storage addresses never reach the browser through item details.
  const details = await (await fetch(`${base}/api/items/cloud-item`)).text();
  assert.doesNotMatch(details, /cloudinary\.com/);

  // The download button: refused without a session, or with an admin or
  // tampered token; a name in the body does not help.
  const post = (cookie) =>
    fetch(`${base}/api/items/r2-item/download`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ name: "Visitor" }),
    });
  const adminToken = (await adminCookie(base)).split("=")[1];
  for (const cookie of [null, `kib_user=${adminToken}`, `${visitorCookie}x`]) {
    const denied = await post(cookie);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).downloadUrl, undefined);
  }
  // Nor does a visitor's token open the admin side.
  const asAdmin = await fetch(`${base}/api/admin/storage/usage`, {
    headers: { cookie: visitorCookie.replace("kib_user", "menu_admin_token") },
  });
  assert.equal(asAdmin.status, 401);

  const logged = await post(visitorCookie);
  assert.equal(logged.status, 200);
  const loggedUrl = new URL((await logged.json()).downloadUrl);
  assert.equal(loggedUrl.host, "test-account.r2.cloudflarestorage.com");
  assert.match(loggedUrl.searchParams.get("response-content-disposition"), /^attachment/);
});

test("older items get their file size looked up once and saved", async (t) => {
  const rows = {
    "b2-item": { id: "b2-item", type: "pdf", provider: "b2", key: "old-notes.pdf" },
    "r2-item": { id: "r2-item", type: "mp4", storage: "r2", key: "1-b.mp4", size: 1536 },
    "lost-item": { id: "lost-item", type: "pdf", provider: "b2", key: "gone.pdf" },
  };
  const saved = [];
  const previousGetItem = db.getItem;
  db.getItem = async (id) => rows[id] || null;
  db.updateItem = async (id, fields) => saved.push({ id, ...fields });
  t.after(() => {
    db.getItem = previousGetItem;
  });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (id) => (await fetch(`${base}/api/items/${id}`)).json();

  assert.equal((await get("b2-item")).size, 4096);
  assert.equal((await get("r2-item")).size, 1536);
  assert.equal((await get("lost-item")).size, undefined);
  assert.deepEqual(saved, [{ id: "b2-item", size: 4096 }]);
});

test("deleting or replacing an item removes its file from the right storage", async (t) => {
  const rows = {
    "r2-item": { id: "r2-item", type: "pdf", storage: "r2", key: "1-a-notes.pdf" },
    "b2-item": { id: "b2-item", type: "pdf", provider: "b2", key: "old-notes.pdf" },
  };
  const previousGetItem = db.getItem;
  db.deleteItem = async (id) => rows[id] || null;
  db.getItem = async (id) => rows[id] || null;
  db.updateItem = async (id, fields) => ({ ...rows[id], ...fields });
  db.deleteSubsection = async () => [rows["r2-item"], rows["b2-item"]];
  t.after(() => {
    db.getItem = previousGetItem;
  });

  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = await adminCookie(base);

  deletedR2Keys.length = 0;
  deletedB2Keys.length = 0;
  for (const id of ["r2-item", "b2-item"]) {
    const response = await fetch(`${base}/api/admin/items/${id}`, { method: "DELETE", headers: { cookie } });
    assert.equal(response.status, 204);
  }
  assert.deepEqual(deletedR2Keys, ["1-a-notes.pdf"]);
  assert.deepEqual(deletedB2Keys, ["old-notes.pdf"]);

  // Replacing a legacy B2 file moves the item to R2 and removes the B2 object.
  deletedR2Keys.length = 0;
  deletedB2Keys.length = 0;
  const replaced = await fetch(`${base}/api/admin/items/b2-item`, {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ storage: "r2", key: "1700000000000-abcd1234-demo.mp4" }),
  });
  assert.equal(replaced.status, 200);
  assert.equal((await replaced.json()).storage, "r2");
  assert.deepEqual(deletedB2Keys, ["old-notes.pdf"]);
  assert.deepEqual(deletedR2Keys, []);

  deletedR2Keys.length = 0;
  deletedB2Keys.length = 0;
  const reverse = await fetch(`${base}/api/admin/items/r2-item`, {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ storage: "b2", key: "new-b2-file.mp4" }),
  });
  assert.equal(reverse.status, 200);
  assert.equal((await reverse.json()).storage, "b2");
  assert.deepEqual(deletedR2Keys, ["1-a-notes.pdf"]);
  assert.deepEqual(deletedB2Keys, []);

  // Deleting a subsection also cleans up the files of the items inside it.
  deletedR2Keys.length = 0;
  deletedB2Keys.length = 0;
  const cascade = await fetch(`${base}/api/admin/subsections/sub-1`, { method: "DELETE", headers: { cookie } });
  assert.equal(cascade.status, 204);
  assert.deepEqual(deletedR2Keys, ["1-a-notes.pdf"]);
  assert.deepEqual(deletedB2Keys, ["old-notes.pdf"]);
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

test("Google sign-in accepts only genuine tokens issued for this site", async (t) => {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const realFetch = global.fetch;
  process.env.GOOGLE_CLIENT_ID = "client-1.apps.googleusercontent.com";
  global.fetch = (url, options) =>
    String(url).includes("googleapis.com/oauth2/v3/certs")
      ? Promise.resolve(
          Response.json({ keys: [{ ...pair.publicKey.export({ format: "jwk" }), kid: "k1" }] })
        )
      : realFetch(url, options);
  const server = app.listen(0);
  t.after(() => {
    server.close();
    global.fetch = realFetch;
    delete process.env.GOOGLE_CLIENT_ID;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const claims = {
    iss: "https://accounts.google.com",
    aud: "client-1.apps.googleusercontent.com",
    email: "Riya@Gmail.com",
    email_verified: true,
    name: "Riya Sharma",
  };
  const token = (changes = {}, key = pair.privateKey, options = {}) =>
    jwt.sign({ ...claims, ...changes }, key, {
      algorithm: "RS256",
      keyid: "k1",
      expiresIn: 600,
      ...options,
    });
  const send = (credential) =>
    fetch(`${base}/api/auth/google`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ credential }),
    });

  const ok = await send(token());
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).user, {
    name: "Riya Sharma",
    email: "riya@gmail.com",
    method: "google",
  });
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/i);
  const cookie = ok.headers.get("set-cookie").split(";")[0];
  const me = await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json();
  assert.equal(me.user.name, "Riya Sharma");
  assert.equal(me.googleClientId, "client-1.apps.googleusercontent.com");

  const bad = [
    token({ aud: "another-site" }),
    token({ iss: "https://evil.example" }),
    token({ email_verified: false }),
    token({}, other.privateKey),
    token({}, pair.privateKey, { expiresIn: -120 }),
    token({}, pair.privateKey, { keyid: "unknown" }),
    jwt.sign(claims, "guess", { keyid: "k1" }),
    "nonsense",
    undefined,
  ];
  for (const credential of bad) assert.equal((await send(credential)).status, 401);
});

test("email sign-in sends a code and accepts it once", async (t) => {
  const previousCreateTransport = nodemailer.createTransport;
  const sent = [];
  let saved;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => sent.push(message),
    close: () => {},
  });
  process.env.ZOHO_EMAIL = "account@example.com";
  process.env.ZOHO_APP_PASSWORD = "test";
  db.saveLoginCode = async (record) => {
    if (saved) return false;
    saved = record;
    return true;
  };
  db.useLoginCode = async ({ email, codeHash }) => {
    if (email !== saved.email || codeHash !== saved.codeHash) return null;
    saved.codeHash = null;
    return { name: saved.name };
  };
  const server = app.listen(0);
  t.after(() => {
    server.close();
    nodemailer.createTransport = previousCreateTransport;
    delete process.env.ZOHO_EMAIL;
    delete process.env.ZOHO_APP_PASSWORD;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) =>
    fetch(`${base}/api/auth/email/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  assert.equal((await post("start", { name: "Aman", email: "not-an-email" })).status, 400);
  assert.equal((await post("start", { name: "", email: "aman@example.com" })).status, 400);
  assert.equal((await post("start", { name: "Aman Verma", email: "Aman@Example.com" })).status, 200);
  assert.deepEqual(sent[0].to, ["aman@example.com"]);
  const code = sent[0].text.match(/\b\d{6}\b/)[0];
  assert.notEqual(saved.codeHash, code);
  assert.doesNotMatch(sent[0].text + sent[0].html, /Aman/);
  assert.equal((await post("start", { name: "Aman Verma", email: "aman@example.com" })).status, 429);

  const wrong = code === "000000" ? "111111" : "000000";
  assert.equal((await post("verify", { email: "aman@example.com", code: wrong })).status, 401);
  assert.equal((await post("verify", { email: "someone@example.com", code })).status, 401);
  const ok = await post("verify", { email: "aman@example.com", code });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).user, {
    name: "Aman Verma",
    email: "aman@example.com",
    method: "email",
  });
  assert.equal((await post("verify", { email: "aman@example.com", code })).status, 401);
});
