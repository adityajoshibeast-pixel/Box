const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const db = require("./db");
const {
  createToken,
  verifyToken,
  requireAdmin,
  COOKIE_NAME,
} = require("./auth");

const {
  USER_COOKIE,
  userCookieOpts,
  cleanName,
  cleanEmail,
  createUserToken,
  readUser,
  googleClientId,
  verifyGoogleCredential,
  newLoginCode,
  hashLoginCode,
} = require("./userAuth");
const { deleteFile } = require("./blob");
const { deleteCloudinaryFile } = require("./cloudinary");
const { nanoid } = require("nanoid");
const {
  isB2Configured,
  getPresignedUploadUrl: getB2UploadUrl,
  getPresignedDownloadUrl: getB2DownloadUrl,
  deleteB2File,
  headB2File,
  getB2Usage,
} = require("./b2");
const {
  isR2Configured,
  getPresignedUploadUrl: getR2UploadUrl,
  getPresignedDownloadUrl: getR2DownloadUrl,
  headR2File,
  deleteR2File,
  getR2Usage,
} = require("./r2");
const {
  sendNewItemNotification,
  sendDownloadNotification,
  sendScheduledPublishNotification,
  sendAskUsNotification,
  sendLoginCode,
  canSendLoginCode,
  getClientIp,
} = require("./notifications");
const { waitUntil } = require("@vercel/functions");

// Runs work after the response without holding it up. On Vercel a function is
// frozen as soon as it responds, so a bare un-awaited promise never finishes
// (this is what silently dropped the owner emails); waitUntil keeps the
// invocation alive until the work is done. Outside Vercel it is a no-op and
// the promise simply runs on.
function runInBackground(promise, label) {
  const guarded = promise.catch((err) => console.error(`${label}:`, err));
  try {
    waitUntil(guarded);
  } catch {
    // Not in a Vercel request context.
  }
}

const app = express();

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "change-me";
const IS_PROD = process.env.NODE_ENV === "production";

// Small CDN caches make repeat navigation fast without materially delaying
// editorial changes. Item feeds deliberately remain uncached below because
// their visibility can change on a schedule.
const PUBLIC_NAVIGATION_CACHE = "public, s-maxage=10, stale-while-revalidate=30";

// --------------------------------------------------
// Middleware
// --------------------------------------------------

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);

app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: false, limit: "4kb" }));

// --------------------------------------------------
// Cookies
// --------------------------------------------------

const cookieOpts = {
  httpOnly: true,
  sameSite: "lax",
  secure: IS_PROD,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

async function publishDueScheduledItems(req) {
  const publishedItems = await db.publishDueItems(new Date());
  const results = [];

  for (const item of publishedItems) {
    try {
      await sendScheduledPublishNotification({ db, req, item });
    } catch (ownerError) {
      console.error("Scheduled publish owner alert failed:", ownerError);
    }
    try {
      const notification = await sendNewItemNotification({ db, req, item });
      results.push({ itemId: item.id, notification });
    } catch (notificationError) {
      console.error("Scheduled publish notification failed:", notificationError);
      results.push({ itemId: item.id, notification: { sent: 0, failed: true } });
    }
  }

  return { published: publishedItems.length, results };
}

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    message: "API is working",
  });
});

// --------------------------------------------------
// ADMIN AUTH
// --------------------------------------------------

app.post("/api/admin/login", (req, res) => {
  const { password } = req.body || {};

  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({
      error: "Wrong password",
    });
  }

  res.cookie(COOKIE_NAME, createToken(), cookieOpts);

  res.json({
    ok: true,
  });
});

app.post("/api/admin/logout", (req, res) => {
  res.clearCookie(COOKIE_NAME);

  res.json({
    ok: true,
  });
});

app.get("/api/admin/check", (req, res) => {
  const token = req.cookies?.[COOKIE_NAME];

  res.json({
    authed: !!token && verifyToken(token),
  });
});

// --------------------------------------------------
// VISITOR SIGN-IN (Google, or a code sent by email)
// --------------------------------------------------

const publicUser = ({ name, email, method }) => ({ name, email, method });

function signIn(res, user) {
  res.cookie(USER_COOKIE, createUserToken(user), userCookieOpts);
  res.json({ user: publicUser(user) });
}

app.get("/api/auth/me", (req, res) => {
  const user = readUser(req);
  res.set("Cache-Control", "private, no-store");
  res.json({
    user: user && publicUser(user),
    googleClientId: googleClientId() || null,
    emailSignIn: canSendLoginCode(),
  });
});

app.post("/api/auth/logout", (_req, res) => {
  const { maxAge, ...opts } = userCookieOpts;
  res.clearCookie(USER_COOKIE, opts);
  res.json({ ok: true });
});

app.post("/api/auth/google", async (req, res, next) => {
  try {
    if (!googleClientId()) {
      return res.status(503).json({ error: "Google sign-in is not set up yet." });
    }
    const user = await verifyGoogleCredential(req.body?.credential);
    if (!user) {
      return res.status(401).json({ error: "Google sign-in failed. Please try again." });
    }
    signIn(res, user);
  } catch (err) {
    next(err);
  }
});

const codeRequests = new Map();

app.post("/api/auth/email/start", async (req, res, next) => {
  try {
    const name = cleanName(req.body?.name);
    const email = cleanEmail(req.body?.email);
    if (name.length < 2) {
      return res.status(400).json({ error: "Please enter your name (at least 2 characters)." });
    }
    if (!email) return res.status(400).json({ error: "Please enter a valid email address." });
    if (!canSendLoginCode()) {
      return res.status(503).json({ error: "Email sign-in is not set up yet." });
    }

    const ip = getClientIp(req);
    const now = Date.now();
    const recent = (codeRequests.get(ip) || []).filter((time) => now - time < 60 * 60 * 1000);
    if (recent.length >= 20) {
      return res.status(429).json({ error: "Too many attempts. Please try again later." });
    }
    codeRequests.set(ip, [...recent, now]);

    const code = newLoginCode();
    const saved = await db.saveLoginCode({ email, name, codeHash: hashLoginCode(email, code) });
    if (!saved) {
      return res.status(429).json({
        error: "A code was sent recently. Check your inbox and spam folder, or try again in a while.",
      });
    }
    try {
      await sendLoginCode({ email, code });
    } catch (mailErr) {
      console.error("Sign-in code email failed:", mailErr);
      return res.status(502).json({
        error: "The code could not be sent. Please try again in a minute.",
      });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/email/verify", async (req, res, next) => {
  try {
    const email = cleanEmail(req.body?.email);
    const code = String(req.body?.code || "").replace(/\s/g, "");
    const match =
      email && /^\d{6}$/.test(code)
        ? await db.useLoginCode({ email, codeHash: hashLoginCode(email, code) })
        : null;
    if (!match) {
      return res.status(401).json({ error: "That code is wrong or has expired." });
    }
    signIn(res, { name: match.name, email, method: "email" });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------
// STORAGE HELPERS
// --------------------------------------------------

const FILE_TYPES = ["pdf", "img", "mp4", "video"];

// New items carry `storage`; items created before the R2 move only have
// `provider` (b2 / cloudinary / blob), and the very oldest have neither and
// live on Vercel Blob.
function getStorage(item) {
  if (!item) return null;
  return item.storage || item.provider || (item.file_url ? "blob" : null);
}

const UPLOAD_PROVIDERS = {
  r2: { label: "Cloudflare R2", configured: isR2Configured, presign: getR2UploadUrl, head: headR2File, usage: getR2Usage, budgetEnv: "R2_STORAGE_BUDGET_GB" },
  b2: { label: "Backblaze B2", configured: isB2Configured, presign: getB2UploadUrl, head: headB2File, usage: getB2Usage, budgetEnv: "B2_STORAGE_BUDGET_GB" },
};

function uploadProvider(storage) {
  return typeof storage === "string" && Object.hasOwn(UPLOAD_PROVIDERS, storage) ? UPLOAD_PROVIDERS[storage] : null;
}

async function storageSummary(id, provider) {
  const budgetGb = Number(process.env[provider.budgetEnv]);
  const budgetBytes = (Number.isFinite(budgetGb) && budgetGb > 0 ? budgetGb : 10) * 1e9;
  const result = { id, label: provider.label, budgetBytes, configured: provider.configured(), usedBytes: null, remainingBytes: null };
  if (!result.configured) return { ...result, status: "not_configured" };
  try {
    const usage = await provider.usage();
    return { ...result, ...usage, remainingBytes: Math.max(0, budgetBytes - usage.usedBytes), status: "ok", checkedAt: new Date().toISOString() };
  } catch (error) {
    console.warn(`${provider.label} usage lookup failed:`, error.message);
    return { ...result, status: "unavailable" };
  }
}

// Removes an item's file from wherever it actually lives. Each helper logs
// and swallows its own errors so a storage hiccup never blocks a DB delete.
async function deleteStoredFile(item) {
  if (!item) return;
  const storage = getStorage(item);
  if (storage === "r2") return deleteR2File(item.key);
  if (storage === "b2") {
    if (isB2Configured()) await deleteB2File(item.key);
    return;
  }
  if (storage === "cloudinary") {
    return deleteCloudinaryFile(item.public_id, item.resource_type);
  }
  if (storage === "blob") return deleteFile(item.file_url);
}

async function deleteStoredFiles(items) {
  await Promise.allSettled((items || []).map((item) => deleteStoredFile(item)));
}

// Items saved before file sizes were recorded get theirs looked up once, on
// first view, and stored on the item. Best-effort and time-boxed: if the
// lookup fails the page simply shows no size.
async function lookUpItemSize(item) {
  const storage = getStorage(item);
  if (storage === "r2" && item.key) return (await headR2File(item.key))?.size || 0;
  if (storage === "b2" && item.key) {
    return isB2Configured() ? (await headB2File(item.key))?.size || 0 : 0;
  }
  if (item.file_url && /^https?:\/\//i.test(item.file_url)) {
    const response = await fetch(item.file_url, {
      method: "HEAD",
      signal: AbortSignal.timeout(2500),
    });
    return response.ok ? Number(response.headers.get("content-length")) || 0 : 0;
  }
  return 0;
}

async function withItemSize(item) {
  if (!item || !FILE_TYPES.includes(item.type) || item.size > 0) return item;
  try {
    const size = await Promise.race([
      lookUpItemSize(item),
      new Promise((resolve) => setTimeout(() => resolve(0), 3000)),
    ]);
    if (size > 0) {
      await db.updateItem(item.id, { size });
      return { ...item, size };
    }
  } catch (err) {
    console.warn("File size lookup failed:", err.message);
  }
  return item;
}

function safeFilename(filename) {
  const cleaned = String(filename || "")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "")
    .slice(-120);
  return cleaned || "file";
}

const STORAGE_KEY_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;

/* =======================================================================
   PRESIGNED UPLOAD - the browser PUTs the file straight to the chosen
   private storage provider. Preserve the previous R2 endpoint for clients.
   ======================================================================= */
async function presignUpload(req, res, storage) {
  try {
    const { filename, contentType } = req.body || {};
    const provider = uploadProvider(storage);
    if (!provider) return res.status(400).json({ error: "Select Cloudflare R2 or Backblaze B2" });
    if (!provider.configured()) return res.status(503).json({ error: `${provider.label} is not configured` });
    if (!filename || typeof filename !== "string") {
      return res.status(400).json({ error: "filename is required" });
    }
    const key = `${Date.now()}-${nanoid(8)}-${safeFilename(filename)}`;
    const { uploadUrl } = await provider.presign(
      key,
      typeof contentType === "string" && contentType ? contentType : undefined
    );
    res.set("Cache-Control", "no-store");
    res.json({ uploadUrl, key, storage });
  } catch (err) {
    console.error("Storage presign error:", err);
    res.status(500).json({ error: err.message || "Could not prepare the upload" });
  }
}
app.post("/api/admin/r2/presign", requireAdmin, (req, res) => presignUpload(req, res, "r2"));
app.post("/api/admin/storage/presign", requireAdmin, (req, res) => presignUpload(req, res, req.body?.storage));
app.get("/api/admin/storage/usage", requireAdmin, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  const providers = await Promise.all(Object.entries(UPLOAD_PROVIDERS).map(([id, provider]) => storageSummary(id, provider)));
  res.json({ providers });
});

// --------------------------------------------------
// PUBLIC ROUTES
// --------------------------------------------------

app.get("/api/sections", async (req, res, next) => {
  try {
    runInBackground(publishDueScheduledItems(req), "Background scheduled publish check failed");
    const sections = await db.listSections();
    res.set("Cache-Control", PUBLIC_NAVIGATION_CACHE);
    res.json(sections);
  } catch (err) {
    next(err);
  }
});

app.get("/api/sections/:id/subsections", async (req, res, next) => {
  try {
    const subsections = await db.listSubsections(
      req.params.id
    );
    res.set("Cache-Control", PUBLIC_NAVIGATION_CACHE);
    res.json(subsections);
  } catch (err) {
    next(err);
  }
});

app.get("/api/sections/:id", async (req, res, next) => {
  try {
    const section = await db.getSection(req.params.id);
    if (!section) return res.status(404).json({ error: "Not found" });
    res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=300");
    res.json(section);
  } catch (err) {
    next(err);
  }
});

app.get("/api/subsections/:id", async (req, res, next) => {
  try {
    const subsection = await db.getSubsection(req.params.id);
    if (!subsection) return res.status(404).json({ error: "Not found" });
    res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=300");
    res.json(subsection);
  } catch (err) {
    next(err);
  }
});

// What visitors may see of an item. Older Cloudinary / Vercel Blob files have a
// permanent public address saved on the item; sending it out would let anyone
// download the file without signing in, so storage details stay on the server.
function toVisitorItem(item) {
  if (!item) return item;
  const { file_url, download_url, public_id, resource_type, key, ...visible } = item;
  return visible;
}

app.get("/api/subsections/:id/items", async (req, res, next) => {
  try {
    // Non-blocking background check so visitor response is served instantly
    runInBackground(publishDueScheduledItems(req), "Background scheduled publish check failed");
    const items = await db.listItems(req.params.id);

    res.set("Cache-Control", "private, no-store");
    res.json(items.map(toVisitorItem));
  } catch (err) {
    next(err);
  }
});

app.get("/api/items/:id", async (req, res, next) => {
  try {
    const item = await db.getItem(req.params.id);

    if (!item) {
      return res.status(404).json({
        error: "Not found",
      });
    }

    res.json(toVisitorItem(await withItemSize(item)));
  } catch (err) {
    next(err);
  }
});

function getItemContentType(item) {
  if (!item) return undefined;
  if (item.type === "pdf") return "application/pdf";
  if (item.type === "mp4" || item.type === "video") {
    const name = String(item.original_name || item.key || "").toLowerCase();
    if (name.endsWith(".webm")) return "video/webm";
    if (name.endsWith(".mov")) return "video/quicktime";
    if (name.endsWith(".mkv")) return "video/x-matroska";
    return "video/mp4";
  }
  if (item.type === "img") {
    const name = String(item.original_name || item.key || "").toLowerCase();
    if (name.endsWith(".png")) return "image/png";
    if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
    if (name.endsWith(".webp")) return "image/webp";
    if (name.endsWith(".svg")) return "image/svg+xml";
    if (name.endsWith(".gif")) return "image/gif";
    return "image/jpeg";
  }
  return undefined;
}

// Works out where an item's file can be fetched from right now, based on
// where it is stored. R2 and B2 buckets are private, so those get a freshly
// signed URL (valid one hour); Cloudinary / Vercel Blob items use the public
// URL saved on the item.
// Where the app itself runs, so we can tell a request that came from one of
// our own pages (the item viewer's <iframe>/<video>/<img>, or a same-page JS
// redirect to the download URL) apart from someone opening or sharing the raw
// API link directly.
function getAppOrigin(req) {
  const configured =
    process.env.PUBLIC_APP_URL ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL;
  if (configured) {
    const withScheme = /^https?:\/\//i.test(configured) ? configured : `https://${configured}`;
    try {
      return new URL(withScheme).origin;
    } catch {
      // Fall through to the request-derived origin below.
    }
  }
  return `${req.protocol}://${req.get("host")}`;
}

// True when this request's Referer is our own site. Browsers send Referer for
// same-origin iframe/video/img loads and for same-page JS navigations, so a
// normal visit using the item viewer always passes. A pasted/shared link, a
// typed-in address bar URL, or a right-click "open frame in new tab" from
// outside the viewer has no matching Referer. This is a best-effort deterrent,
// not real access control — someone can still forge headers or screen-record.
function isOwnPageRequest(req) {
  const referer = req.get("referer") || req.get("referrer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === getAppOrigin(req);
  } catch {
    return false;
  }
}

function sendGoBackPage(
  res,
  {
    status = 403,
    title = "This link can't be opened directly",
    text = "Please go back to the file's page and use the Download button there.",
  } = {}
) {
  res.status(status).type("html").send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Keep In Box</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #141221; color: #f4f2fb; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0; padding: 24px; text-align: center; }
      .card { max-width: 420px; }
      h1 { font-size: 20px; margin: 0 0 12px; }
      p { font-size: 15px; line-height: 1.5; color: #c9c5dc; margin: 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${title}</h1>
      <p>${text}</p>
    </div>
  </body>
</html>`);
}

async function resolveFileUrl(item, { download = false } = {}) {
  const storage = getStorage(item);

  if (storage === "r2") {
    if (!item.key) throw new Error("R2 item has no key");
    return getR2DownloadUrl(item.key, {
      filename: item.original_name,
      inline: !download,
      contentType: getItemContentType(item),
    });
  }

  if (storage === "b2") {
    if (!item.key || !isB2Configured()) {
      throw new Error("Backblaze B2 is not configured, so this older file cannot be opened");
    }
    return getB2DownloadUrl(item.key, {
      download,
      filename: item.original_name,
      contentType: getItemContentType(item),
    });
  }

  const target = download ? item.download_url || item.file_url : item.file_url;
  const url = new URL(target);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Unsupported file URL");
  }
  return url.toString();
}

// View an item's file inline. Public, no sign-in needed (same as viewing the
// item itself). Never cached: the signed target expires, and visibility can
// change at any time. Old ?download=1 links go to the download route, which
// asks for sign-in and alerts the owner.
app.get("/api/items/:id/open", async (req, res, next) => {
  try {
    const item = await db.getItem(req.params.id);
    res.set("Cache-Control", "no-store");
    if (!item || !FILE_TYPES.includes(item.type)) {
      return res.status(404).json({ error: "Not found" });
    }
    if (req.query.download === "1") {
      return res.redirect(302, `/api/items/${encodeURIComponent(item.id)}/download`);
    }

    // Mobile video playback (iOS Safari in particular hands range requests
    // to its own media engine, which does not reliably carry a page's
    // Referer) needs this request to go through even without one, so the
    // Referer gate only applies to PDFs and images. A video opened as a page
    // of its own (pasted link, new tab) is still turned away: browsers mark
    // that as a navigation, which a <video> element never is.
    const isVideoItem = item.type === "mp4" || item.type === "video";
    const isNavigation = req.get("sec-fetch-mode") === "navigate";
    if (isVideoItem ? isNavigation : !isOwnPageRequest(req)) {
      return sendGoBackPage(res);
    }

    let url;
    try {
      url = await resolveFileUrl(item);
    } catch (resolveErr) {
      console.error("Open file error:", resolveErr.message);
      return res.status(404).json({ error: "File is unavailable" });
    }
    res.redirect(302, url);
  } catch (err) {
    next(err);
  }
});

// The signed address of an item's file plus its size, as JSON. The PDF viewer
// uses this to fetch the file straight from storage in byte ranges, so it can
// show the first page without downloading the whole document. Same exposure
// as /open above, which hands out the same URL as a redirect.
app.get("/api/items/:id/view-url", async (req, res, next) => {
  try {
    const item = await db.getItem(req.params.id);
    res.set("Cache-Control", "private, no-store");
    if (!item || !FILE_TYPES.includes(item.type)) {
      return res.status(404).json({ error: "Not found" });
    }
    if (!isOwnPageRequest(req)) {
      return res.status(403).json({ error: "Open this file from its page" });
    }

    try {
      const [url, sized] = await Promise.all([
        resolveFileUrl(item),
        withItemSize(item),
      ]);
      res.json({ url, size: Number(sized.size) || 0 });
    } catch (resolveErr) {
      console.error("View URL error:", resolveErr.message);
      res.status(404).json({ error: "File is unavailable" });
    }
  } catch (err) {
    next(err);
  }
});

async function resolveDownloadUrl(item) {
  return new URL(await resolveFileUrl(item, { download: true }));
}

// Downloading needs a signed-in visitor. The name and email in the owner's
// alert come from their verified session, never from the request body.
app.post("/api/items/:id/download", async (req, res, next) => {
  try {
    const user = readUser(req);
    res.set("Cache-Control", "private, no-store");
    if (!user) return res.status(401).json({ error: "Please sign in to download files." });

    const item = await db.getItem(req.params.id);

    if (!item || !FILE_TYPES.includes(item.type)) {
      return res.status(404).json({ error: "File not found" });
    }

    let downloadUrl;
    try {
      downloadUrl = await resolveDownloadUrl(item);
    } catch (resolveErr) {
      console.error("Resolve download error:", resolveErr.message);
      return res.status(404).json({ error: "Download is unavailable" });
    }

    // Send owner notification in background so download starts in milliseconds
    runInBackground(
      sendDownloadNotification({ db, req, item, user }),
      "Download notification failed"
    );

    return res.json({ ok: true, downloadUrl: downloadUrl.toString() });
  } catch (err) {
    next(err);
  }
});

app.get("/api/items/:id/download", async (req, res, next) => {
  try {
    const user = readUser(req);
    res.set("Cache-Control", "private, no-store");
    if (!user) {
      return sendGoBackPage(res, {
        status: 401,
        title: "Please sign in to download",
        text: "Open the file's page, press Download and sign in with Google or your email.",
      });
    }

    const item = await db.getItem(req.params.id);

    if (!item || !FILE_TYPES.includes(item.type)) {
      return res.status(404).json({ error: "File not found" });
    }

    let downloadUrl;
    try {
      downloadUrl = await resolveDownloadUrl(item);
    } catch (resolveErr) {
      console.error("Resolve download error:", resolveErr.message);
      return res.status(404).json({ error: "Download is unavailable" });
    }

    runInBackground(
      sendDownloadNotification({ db, req, item, user }),
      "Download notification failed"
    );

    return res.redirect(302, downloadUrl.toString());
  } catch (err) {
    next(err);
  }
});

app.get("/api/cron/publish-scheduled", async (req, res, next) => {
  try {
    const cronSecret = String(process.env.CRON_SECRET || "").trim();
    if (cronSecret && req.get("authorization") !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const result = await publishDueScheduledItems(req);
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------
// UPDATE SUBSCRIPTIONS
// --------------------------------------------------

const subscribeAttempts = new Map();

app.post("/api/subscribe", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const honeypot = String(req.body?.website || "").trim();
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const recentAttempts = (subscribeAttempts.get(ip) || []).filter(
      (time) => now - time < 60 * 60 * 1000
    );

    if (honeypot) return res.status(200).json({ ok: true });
    if (recentAttempts.length >= 10) {
      return res.status(429).json({ error: "Too many attempts. Please try again later." });
    }
    subscribeAttempts.set(ip, [...recentAttempts, now]);

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email)
    ) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    await db.subscribe(email);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post("/api/unsubscribe", async (req, res, next) => {
  try {
    const token = String(req.body?.token || "").trim();
    if (!token || token.length > 100) {
      return res.status(400).json({ error: "Invalid unsubscribe link." });
    }
    await db.unsubscribe(token);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------
// ASK US (User Direct Inquiries)
// --------------------------------------------------

const askUsAttempts = new Map();

app.post("/api/ask-us", async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const message = String(req.body?.message || "").trim();
    const honeypot = String(req.body?.website || "").trim();
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();

    if (honeypot) return res.status(200).json({ ok: true });

    const recentAttempts = (askUsAttempts.get(ip) || []).filter(
      (time) => now - time < 60 * 60 * 1000
    );
    if (recentAttempts.length >= 8) {
      return res.status(429).json({ error: "Too many messages sent. Please try again later." });
    }
    askUsAttempts.set(ip, [...recentAttempts, now]);

    if (!name || name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: "Please enter your name (at least 2 characters)." });
    }

    if (
      !email ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email)
    ) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    if (!message || message.length < 5 || message.length > 4000) {
      return res.status(400).json({ error: "Please enter your message (at least 5 characters)." });
    }

    if (typeof db.saveAskUsMessage === "function") {
      await db
        .saveAskUsMessage({
          name,
          email,
          message,
          ip,
          userAgent: req.get("user-agent") || "unknown",
        })
        .catch((dbErr) => console.warn("Ask Us db save warning:", dbErr.message));
    }

    await sendAskUsNotification({ req, name, email, message });

    res.status(200).json({ ok: true, message: "Your message has been sent successfully!" });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------
// ADMIN ROUTER
// --------------------------------------------------

const admin = express.Router();

admin.use(requireAdmin);

// --------------------------------------------------
// SECTIONS
// --------------------------------------------------

admin.post("/sections", async (req, res, next) => {
  try {
    const title = (req.body.title || "").trim();

    if (!title) {
      return res.status(400).json({
        error: "Title required",
      });
    }

    const section = await db.createSection(title);

    res.status(201).json(section);
  } catch (err) {
    next(err);
  }
});

admin.put("/sections/:id", async (req, res, next) => {
  try {
    const title = (req.body.title || "").trim();

    const row = await db.updateSection(
      req.params.id,
      title
    );

    if (!row) {
      return res.status(404).json({
        error: "Not found",
      });
    }

    res.json(row);
  } catch (err) {
    next(err);
  }
});

admin.delete("/sections/:id", async (req, res, next) => {
  try {
    const removedItems = await db.deleteSection(req.params.id);
    await deleteStoredFiles(removedItems);

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

admin.post("/sections/:id/reorder", async (req, res, next) => {
  try {
    const direction =
      req.body.direction === "up"
        ? -1
        : 1;

    await db.reorderSection(
      req.params.id,
      direction
    );

    res.json({
      ok: true,
    });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------
// SUBSECTIONS
// --------------------------------------------------

admin.post(
  "/sections/:id/subsections",
  async (req, res, next) => {
    try {
      const title = (req.body.title || "").trim();

      if (!title) {
        return res.status(400).json({
          error: "Title required",
        });
      }

      const subsection = await db.createSubsection(
        req.params.id,
        title
      );

      res.status(201).json(subsection);
    } catch (err) {
      next(err);
    }
  }
);

admin.put("/subsections/:id", async (req, res, next) => {
  try {
    const title = (req.body.title || "").trim();

    const row = await db.updateSubsection(
      req.params.id,
      title
    );

    if (!row) {
      return res.status(404).json({
        error: "Not found",
      });
    }

    res.json(row);
  } catch (err) {
    next(err);
  }
});

admin.delete("/subsections/:id", async (req, res, next) => {
  try {
    const removedItems = await db.deleteSubsection(req.params.id);
    await deleteStoredFiles(removedItems);

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

admin.post(
  "/subsections/:id/reorder",
  async (req, res, next) => {
    try {
      const direction =
        req.body.direction === "up"
          ? -1
          : 1;

      await db.reorderSubsection(
        req.params.id,
        direction
      );

      res.json({
        ok: true,
      });
    } catch (err) {
      next(err);
    }
  }
);

// --------------------------------------------------
// ITEMS
// --------------------------------------------------

admin.get("/subsections/:id/items", async (req, res, next) => {
  try {
    runInBackground(publishDueScheduledItems(req), "Admin background publish check failed");
    const items = await db.listItems(req.params.id, { includePrivate: true });
    res.set("Cache-Control", "private, no-store");
    res.json(items);
  } catch (err) {
    next(err);
  }
});

admin.post("/subsections/:id/items", async (req, res, next) => {
  try {
    const { title, type, url, original_name, key } = req.body;
    if (!title || !type) return res.status(400).json({ error: "Title and type are required" });
    if (!["link", "pdf", "img", "mp4", "video"].includes(type)) return res.status(400).json({ error: "Invalid type" });

    const requestedVisibility = req.body.visibility === "private" ? "private" : "public";
    const publishAfterMinutes = Number(req.body.publish_after_minutes);
    const publishAfterDays = Number(req.body.publish_after_days);
    const publishAt = req.body.publish_at;
    const hasMinuteSchedule = type !== "link" && publishAfterMinutes === 1;
    const hasDaySchedule =
      type !== "link" &&
      Number.isInteger(publishAfterDays) &&
      publishAfterDays >= 1 &&
      publishAfterDays <= 7;
    const hasCustomSchedule = type !== "link" && publishAt && !isNaN(new Date(publishAt).getTime()) && new Date(publishAt) > new Date();
    const hasSchedule = hasMinuteSchedule || hasDaySchedule || hasCustomSchedule;
    const fields = {
      title: title.trim(),
      type,
      created_at: new Date(),
      visibility: type === "link" ? "public" : hasSchedule ? "private" : requestedVisibility,
    };
    if (hasCustomSchedule) {
      fields.scheduled_publish_at = new Date(publishAt);
    } else if (hasMinuteSchedule || hasDaySchedule) {
      fields.scheduled_publish_at = new Date(
        Date.now() +
          (hasMinuteSchedule ? 60 * 1000 : publishAfterDays * 24 * 60 * 60 * 1000)
      );
    }
    if (type === "link") {
      if (!url || !/^https?:\/\//i.test(url)) {
        return res.status(400).json({ error: "A valid http(s) URL is required for a link" });
      }
      fields.url = url.trim();
    } else {
      // Confirm the file really arrived in the selected provider before saving.
      const storage = req.body.storage || req.body.provider;
      const provider = uploadProvider(storage);
      if (!provider || typeof key !== "string" || !STORAGE_KEY_PATTERN.test(key)) {
        return res.status(400).json({
          error: `A ${type} file uploaded to Cloudflare R2 or Backblaze B2 is required`,
        });
      }
      if (!provider.configured()) return res.status(503).json({ error: `${provider.label} is not configured` });
      const uploaded = await provider.head(key);
      if (!uploaded) {
        return res.status(400).json({
          error: `The uploaded file was not found in ${provider.label}. Please upload it again.`,
        });
      }

      fields.storage = storage;
      fields.provider = storage; // mirror of `storage` for older code paths
      fields.key = key;
      fields.size = uploaded.size;
      fields.original_name = original_name || title;
    }
    const item = await db.createItem(req.params.id, fields);
    let notification = { sent: 0, withheld: fields.visibility !== "public" };

    if (fields.visibility === "public") {
      try {
        notification = await sendNewItemNotification({ db, req, item });
      } catch (notificationError) {
        // The resource is already safely stored, so an email-provider outage
        // must not make the admin retry and accidentally create a duplicate.
        console.error("Update notification failed:", notificationError);
        notification = { sent: 0, failed: true };
      }
    }

    res.status(201).json({ ...item, notification });
  } catch (err) {
    next(err);
  }
});

admin.put("/items/:id/visibility", async (req, res, next) => {
  try {
    const existing = await db.getItem(req.params.id, { includePrivate: true });
    if (!existing || !FILE_TYPES.includes(existing.type)) {
      return res.status(404).json({ error: "File not found" });
    }

    const visibility = req.body?.visibility === "public" ? "public" : "private";
    const wasPublic = existing.visibility !== "private";
    const updated = await db.setItemVisibility(req.params.id, visibility);
    let notification = { sent: 0 };

    if (visibility === "public" && !wasPublic) {
      try {
        notification = await sendNewItemNotification({ db, req, item: updated });
      } catch (notificationError) {
        console.error("Visibility update notification failed:", notificationError);
        notification = { sent: 0, failed: true };
      }
    }

    res.json({ ...updated, notification });
  } catch (err) {
    next(err);
  }
});

admin.get("/scheduled-items", async (req, res, next) => {
  try {
    const items = await db.listScheduledItems();
    res.set("Cache-Control", "private, no-store");
    res.json(items);
  } catch (err) {
    next(err);
  }
});

admin.get("/items/:id/open", async (req, res, next) => {
  try {
    const item = await db.getItem(req.params.id, { includePrivate: true });
    res.set("Cache-Control", "private, no-store");
    if (!item || !FILE_TYPES.includes(item.type)) {
      return res.status(404).json({ error: "Not found" });
    }

    let url;
    try {
      url = await resolveFileUrl(item);
    } catch (resolveErr) {
      console.error("Admin preview error:", resolveErr.message);
      return res.status(404).json({ error: "File is unavailable" });
    }
    res.redirect(302, url);
  } catch (err) {
    next(err);
  }
});

admin.put("/items/:id/schedule", async (req, res, next) => {
  try {
    const existing = await db.getItem(req.params.id, { includePrivate: true });
    if (!existing || !FILE_TYPES.includes(existing.type)) {
      return res.status(404).json({ error: "File not found" });
    }

    if (req.body?.days === null) {
      const updated = await db.scheduleItem(req.params.id, null);
      return res.json(updated);
    }

    const minutes = Number(req.body?.minutes);
    const days = Number(req.body?.days);
    const customDate = req.body?.date;
    const isMinuteTest = minutes === 1;

    if (customDate) {
      const publishAt = new Date(customDate);
      if (isNaN(publishAt.getTime()) || publishAt <= new Date()) {
        return res.status(400).json({ error: "Schedule date must be in the future" });
      }
      const updated = await db.scheduleItem(req.params.id, publishAt);
      return res.json(updated);
    }

    if (!isMinuteTest && (!Number.isInteger(days) || days < 1 || days > 7)) {
      return res.status(400).json({ error: "Schedule must be between 1 and 7 days" });
    }

    const publishAt = new Date(
      Date.now() + (isMinuteTest ? 60 * 1000 : days * 24 * 60 * 60 * 1000)
    );
    const updated = await db.scheduleItem(req.params.id, publishAt);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

admin.put("/items/:id", async (req, res, next) => {
  try {
    const existing = await db.getItem(req.params.id, { includePrivate: true });

    if (!existing) {
      return res.status(404).json({
        error: "Not found",
      });
    }

    const fields = {};

    if (req.body.title) {
      fields.title =
        req.body.title.trim();
    }

    if (
      existing.type === "link" &&
      req.body.url
    ) {
      if (
        !/^https?:\/\//i.test(req.body.url)
      ) {
        return res.status(400).json({
          error:
            "A valid http(s) URL is required",
        });
      }

      fields.url =
        req.body.url.trim();
    }

    // Replacing the file: verify it in its selected provider before switching.
    const newStorage = req.body.storage || req.body.provider;
    const replacingFile =
      existing.type !== "link" && req.body.key && (req.body.key !== existing.key || newStorage !== getStorage(existing));
    if (replacingFile) {
      const provider = uploadProvider(newStorage);
      if (!provider || typeof req.body.key !== "string" || !STORAGE_KEY_PATTERN.test(req.body.key)) {
        return res.status(400).json({
          error: "A replacement file uploaded to Cloudflare R2 or Backblaze B2 is required",
        });
      }
      if (!provider.configured()) return res.status(503).json({ error: `${provider.label} is not configured` });
      const uploaded = await provider.head(req.body.key);
      if (!uploaded) {
        return res.status(400).json({
          error: `The uploaded file was not found in ${provider.label}. Please upload it again.`,
        });
      }
      fields.storage = newStorage;
      fields.provider = newStorage;
      fields.key = req.body.key;
      fields.size = uploaded.size;
      fields.original_name = req.body.original_name || existing.original_name;
      // Clear pointers that belonged to the old Cloudinary / Blob file.
      fields.file_url = null;
      fields.download_url = null;
      fields.public_id = null;
      fields.resource_type = null;
    }

    const updated = await db.updateItem(
      req.params.id,
      fields
    );

    // Only remove the old file once the item safely points at the new one.
    if (replacingFile && updated) await deleteStoredFile(existing);

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

admin.delete("/items/:id", async (req, res, next) => {
  try {
    const row = await db.deleteItem(req.params.id);
    await deleteStoredFile(row);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

admin.post(
  "/items/:id/reorder",
  async (req, res, next) => {
    try {
      const direction =
        req.body.direction === "up"
          ? -1
          : 1;

      await db.reorderItem(
        req.params.id,
        direction
      );

      res.json({
        ok: true,
      });
    } catch (err) {
      next(err);
    }
  }
);

// --------------------------------------------------
// MOUNT ADMIN ROUTES
// --------------------------------------------------

app.use("/api/admin", admin);

// --------------------------------------------------
// ERROR HANDLER
// --------------------------------------------------

app.use((err, _req, res, _next) => {
  console.error("API ERROR:", err);

  if (res.headersSent) {
    return;
  }

  res.status(500).json({
    error:
      err.message ||
      "Internal server error",
  });
});

// --------------------------------------------------
// EXPORT
// --------------------------------------------------

module.exports = app;
