import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";

// Rendered through Vite's asset pipeline so the worker ships as a local file
// (no CDN fetch at runtime).
const PDF_WORKER_URL = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;

// Our own PDF viewer: pdf.js parses the file and we paint each page onto a
// <canvas> ourselves. Unlike handing a raw PDF URL to the browser's built-in
// viewer (via an <iframe>), a canvas has no toolbar, no print icon and no
// download icon at all - there is nothing in it for `#toolbar=0` to hide or
// fail to hide. The page's own Download button stays the only way out.
export default function PdfViewer({ src, title, onReady, onError }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const docRef = useRef(null);
  const renderTaskRef = useRef(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [renderTick, setRenderTick] = useState(0);
  const [status, setStatus] = useState("loading"); // loading | ready | error

  // Load the document whenever the file changes.
  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setPageNum(1);
    setNumPages(0);
    docRef.current = null;

    const loadingTask = pdfjsLib.getDocument({ url: src });
    loadingTask.promise
      .then((pdf) => {
        if (cancelled) return;
        docRef.current = pdf;
        setNumPages(pdf.numPages);
        setStatus("ready");
        onReady?.();
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("PDF load error:", err);
        setStatus("error");
        onError?.(err);
      });

    return () => {
      cancelled = true;
      loadingTask.destroy?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  // Paint the current page. Re-runs on page change and on container resize
  // (renderTick), so rotating a phone or resizing the window stays sharp.
  useEffect(() => {
    if (status !== "ready" || !docRef.current) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const page = await docRef.current.getPage(pageNum);
        if (cancelled) return;
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) return;

        const natural = page.getViewport({ scale: 1 });
        const available = container.clientWidth || natural.width;
        const scale = Math.max(0.4, Math.min(2.5, available / natural.width));
        const dpr = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale });

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTaskRef.current?.cancel();
        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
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

  // Re-render at the new width after a resize (debounced).
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return undefined;
    let timer;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setRenderTick((t) => t + 1), 150);
    });
    observer.observe(container);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  if (status === "error") {
    return (
      <p className="viewer-media-error" role="alert">
        The PDF could not be displayed here. Try the Download button.
      </p>
    );
  }

  return (
    <div className="pdf-canvas-wrap" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className="pdf-canvas"
        onContextMenu={(e) => e.preventDefault()}
        aria-label={title}
      />
      {status === "loading" && (
        <div className="pdf-loading-card" role="status">
          <span className="pdf-loading-spinner" aria-hidden="true" />
          PDF is loading…
        </div>
      )}
      {status === "ready" && numPages > 1 && (
        <div className="pdf-pager">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPageNum((n) => Math.max(1, n - 1))}
            disabled={pageNum <= 1}
          >
            Prev
          </button>
          <span className="pdf-pager-count">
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
