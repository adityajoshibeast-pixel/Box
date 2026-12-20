// Small in-memory helpers that let pages start work before they are asked to:
// remembering what was already loaded, and warming up what a visitor is about
// to open. Everything here is a best-effort speed-up; nothing depends on it.
import { api } from "./api.js";
import { createRangeSource } from "./pdfRange.js";

// ---------- Lists: show the last known copy at once, then refresh ----------

const lists = new Map(); // key -> last loaded value

export function peekCached(key) {
  return lists.get(key);
}

export function remember(key, value) {
  lists.set(key, value);
  return value;
}

// ---------- Items ----------

const items = new Map(); // id -> item, from a list or from its own request

export function rememberItems(list) {
  for (const item of list || []) items.set(item.id, item);
}

export function peekItem(id) {
  return items.get(id) || null;
}

export function loadItem(id) {
  return api.getItem(id).then((item) => {
    if (item) items.set(id, item);
    return item;
  });
}

// ---------- Signed file addresses ----------

// A signed address is good for at least an hour; reuse one for 20 minutes.
const VIEW_URL_TTL_MS = 20 * 60 * 1000;
const viewUrls = new Map(); // id -> { promise, at }

export function getViewUrl(id, { fresh = false } = {}) {
  const cached = viewUrls.get(id);
  if (!fresh && cached && Date.now() - cached.at < VIEW_URL_TTL_MS) return cached.promise;
  const promise = api.getItemViewUrl(id);
  const entry = { promise, at: Date.now() };
  viewUrls.set(id, entry);
  promise.catch(() => {
    if (viewUrls.get(id) === entry) viewUrls.delete(id);
  });
  return promise;
}

// ---------- PDF warm-up ----------

let pdfViewerModule = null;

// The pdf.js viewer is a big download, kept out of the main bundle. Fetching
// it early means it is already there when a PDF is opened.
export function preloadPdfViewer() {
  pdfViewerModule ||= import("./components/PdfViewer.jsx").catch((err) => {
    pdfViewerModule = null;
    throw err;
  });
  return pdfViewerModule;
}

const pdfSources = new Map(); // id -> Promise<source | null>
const pdfInUse = new Set(); // ids a viewer on screen is already reading

// Starts downloading the first parts of a PDF. Resolves to null when the file
// cannot be read in ranges (unknown size), in which case the viewer falls
// back to a plain whole-file load.
export function openPdfSource(id) {
  // A viewer already has this file: a second download would be pure waste.
  if (pdfInUse.has(id)) return null;
  return pendingPdfSource(id);
}

function pendingPdfSource(id) {
  let pending = pdfSources.get(id);
  if (!pending) {
    pending = getViewUrl(id).then(({ url, size }) =>
      size > 0
        ? createRangeSource(url, size, {
            refreshUrl: () => getViewUrl(id, { fresh: true }).then((next) => next.url),
          })
        : null
    );
    pending.catch(() => {});
    pdfSources.set(id, pending);
  }
  return pending;
}

// A source hands each part over once, so the viewer takes it out of the map.
// Call releasePdfSource when that viewer goes away.
export function takePdfSource(id) {
  const pending = pendingPdfSource(id);
  pdfSources.delete(id);
  pdfInUse.add(id);
  return pending;
}

export function releasePdfSource(id) {
  pdfInUse.delete(id);
}

// Runs a warm-up when the browser has a quiet moment, and not at all for
// visitors who asked their browser to save data.
export function whenIdle(work) {
  if (navigator.connection?.saveData) return () => {};
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(work, { timeout: 2500 });
    return () => window.cancelIdleCallback(handle);
  }
  const timer = window.setTimeout(work, 600);
  return () => window.clearTimeout(timer);
}

// Hover / focus on a file card: cheap warm-up only (no file data yet).
export function warmItem(item) {
  if (!item || item.type === "link") return;
  import("./pages/ItemViewer.jsx").catch(() => {});
  getViewUrl(item.id).catch(() => {});
  if (item.type === "pdf") preloadPdfViewer().catch(() => {});
}

// Press / tap on a file card: the visitor is opening it, so start the PDF
// download right away instead of after the page change.
export function startItem(item) {
  warmItem(item);
  if (item?.type === "pdf") openPdfSource(item.id);
}
