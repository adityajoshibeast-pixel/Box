import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import { getViewUrl, releasePdfSource, takePdfSource } from "../itemData.js";

// Rendered through Vite's asset pipeline so the worker ships as a local file
// (no CDN fetch at runtime).
const PDF_WORKER_URL = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;

// One worker for the whole visit, started as soon as this module loads so it
// is booting while the first bytes of the file are still on their way.
let sharedWorker = null;
function getWorker() {
  if (!sharedWorker || sharedWorker.destroyed) {
    sharedWorker = new pdfjsLib.PDFWorker({ name: "kib-pdf" });
  }
  return sharedWorker;
}
try {
  getWorker();
} catch {
  // Created again on first use.
}

// Sharp on phones without painting more pixels than anyone can see: a 3x
// screen would otherwise mean 9x the work of a 1x one for the same page.
const MAX_PIXEL_RATIO = 2;
const MAX_CANVAS_PIXELS = 8_000_000;

class RangeTransport extends pdfjsLib.PDFDataRangeTransport {
  constructor(source, head, onFail) {
    super(source.size, head);
    this.source = source;
    this.onFail = onFail;
  }

  requestDataRange(begin, end) {
    this.source.read(begin, end).then(
      (chunk) => this.onDataRange(begin, chunk),
      (err) => this.onFail(err)
    );
  }

  abort() {
    this.source.abort();
  }
}

// Opens the document. Preferred path: read it from storage in byte ranges, so
// page 1 can be shown long before a large file has finished downloading. If
// that is not possible for this file, fall back to a plain whole-file load.
async function openDocument(itemId, { onRangeFail, isCancelled, track }) {
  let source = null;
  try {
    source = await takePdfSource(itemId);
    if (source) {
      track({ destroy: () => source.abort() });
      const head = await source.head;
      if (isCancelled()) return null;
      const task = pdfjsLib.getDocument({
        range: new RangeTransport(source, head, onRangeFail),
        length: source.size,
        rangeChunkSize: source.chunkSize,
        // Only fetch what the pages being looked at need.
        disableAutoFetch: true,
        disableStream: true,
        worker: getWorker(),
      });
      track(task);
      return await task.promise;
    }
  } catch (err) {
    if (isCancelled()) return null;
    console.warn("PDF range loading unavailable, loading the whole file:", err);
    source?.abort();
  }

  const { url } = await getViewUrl(itemId);
  if (isCancelled()) return null;
  // Our own range reads need the storage bucket's CORS policy to allow the
  // `Range` request header; when it doesn't (or any other range probe
  // fails), fall all the way back to one plain whole-file GET instead of
  // letting pdf.js try its own range probing, which hits the same wall.
  const task = pdfjsLib.getDocument({
    url,
    worker: getWorker(),
    disableRange: true,
    disableStream: true,
  });
  track(task);
  return task.promise;
}

// Our own PDF viewer: pdf.js parses the file and we paint each page onto a
// <canvas> ourselves. Unlike handing a raw PDF URL to the browser's built-in
// viewer (via an <iframe>), a canvas has no toolbar, no print icon and no
// download icon at all - there is nothing in it for `#toolbar=0` to hide or
// fail to hide. The page's own Download button stays the only way out.
export default function PdfViewer({ itemId, title, onReady, onError }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const docRef = useRef(null);
  const renderTaskRef = useRef(null);
  const paintedRef = useRef(false);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [renderTick, setRenderTick] = useState(0);
  const [status, setStatus] = useState("loading"); // loading | ready | error
  const [painting, setPainting] = useState(false);

  // Load the document whenever the file changes.
  useEffect(() => {
    let cancelled = false;
    const opened = [];
    setStatus("loading");
    setPageNum(1);
    setNumPages(0);
    docRef.current = null;
    paintedRef.current = false;

    const fail = (err) => {
      if (cancelled) return;
      console.error("PDF load error:", err);
      setStatus("error");
      onError?.(err);
    };

    openDocument(itemId, {
      onRangeFail: fail,
      isCancelled: () => cancelled,
      track: (task) => opened.push(task),
    })
      .then((pdf) => {
        if (cancelled || !pdf) return;
        docRef.current = pdf;
        setNumPages(pdf.numPages);
        setStatus("ready");
      })
      .catch(fail);

    return () => {
      cancelled = true;
      releasePdfSource(itemId);
      renderTaskRef.current?.cancel();
      for (const task of opened) {
        try {
          task.destroy?.();
        } catch {
          // Already gone.
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Paint the current page. Re-runs on page change and when the container
  // gets a new width (renderTick), so rotating a phone stays sharp.
  useEffect(() => {
    const pdf = docRef.current;
    if (status !== "ready" || !pdf) return undefined;
    let cancelled = false;
    setPainting(true);

    (async () => {
      try {
        const page = await pdf.getPage(pageNum);
        if (cancelled) return;
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) return;

        const natural = page.getViewport({ scale: 1 });
        const available = container.clientWidth || natural.width;
        const scale = Math.max(0.4, Math.min(2.5, available / natural.width));
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(
          window.devicePixelRatio || 1,
          MAX_PIXEL_RATIO,
          Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height))
        );

        // Draw off-screen and swap the finished page in, so the page on
        // screen never blanks or shows a half-drawn one.
        const buffer = document.createElement("canvas");
        buffer.width = Math.floor(viewport.width * ratio);
        buffer.height = Math.floor(viewport.height * ratio);
        const bufferCtx = buffer.getContext("2d", { alpha: false });
        bufferCtx.setTransform(ratio, 0, 0, ratio, 0, 0);

        renderTaskRef.current?.cancel();
        const task = page.render({ canvasContext: bufferCtx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        canvas.getContext("2d", { alpha: false }).drawImage(buffer, 0, 0);
        buffer.width = 0; // release its memory now
        setPainting(false);

        if (!paintedRef.current) {
          paintedRef.current = true;
          onReady?.();
        }

        // Start fetching the next page while this one is being read.
        if (pageNum < pdf.numPages) {
          pdf
            .getPage(pageNum + 1)
            .then((next) => !cancelled && next.getOperatorList())
            .catch(() => {});
        }
      } catch (err) {
        if (err?.name === "RenderingCancelledException") return;
        if (!cancelled) {
          console.error("PDF render error:", err);
          setStatus("error");
          onError?.(err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, pageNum, renderTick]);

  // Re-render after the available width changes (debounced). Height is
  // ignored on purpose: painting a page changes the height, and reacting to
  // that would draw every page twice.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return undefined;
    let timer;
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = container.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setRenderTick((t) => t + 1), 150);
    });
    observer.observe(container);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  // Left / right arrow keys turn the page.
  useEffect(() => {
    if (numPages < 2) return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return;
      if (event.key === "ArrowRight") setPageNum((n) => Math.min(numPages, n + 1));
      else if (event.key === "ArrowLeft") setPageNum((n) => Math.max(1, n - 1));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [numPages]);

  if (status === "error") {
    return (
      <p className="viewer-media-error" role="alert">
        The PDF could not be displayed here. Try the Download button.
      </p>
    );
  }

  const firstPaintPending = !paintedRef.current;

  return (
    <div className="pdf-canvas-wrap" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className={`pdf-canvas${firstPaintPending ? " is-empty" : ""}${
          painting && !firstPaintPending ? " is-updating" : ""
        }`}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={title}
      />
      {firstPaintPending && (
        <div className="pdf-loading-card" role="status">
          <span className="pdf-loading-spinner" aria-hidden="true" />
          PDF is loading…
        </div>
      )}
      {!firstPaintPending && numPages > 1 && (
        <div className="pdf-pager">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPageNum((n) => Math.max(1, n - 1))}
            disabled={pageNum <= 1}
          >
            Prev
          </button>
          <span className="pdf-pager-count" aria-live="polite">
            {painting && <span className="pdf-loading-spinner pdf-pager-spinner" aria-hidden="true" />}
            Page {pageNum} of {numPages}
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPageNum((n) => Math.min(numPages, n + 1))}
            disabled={pageNum >= numPages}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
