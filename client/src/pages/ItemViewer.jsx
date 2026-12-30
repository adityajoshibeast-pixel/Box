import { useState, useEffect, lazy, Suspense } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api } from "../api.js";
import TopBar from "../components/TopBar.jsx";
import Watermark from "../components/Watermark.jsx";
import { ErrorState } from "../components/ViewerStates.jsx";
import VideoPlayer from "../components/VideoPlayer.jsx";
import { formatBytes, getViewPath, Icon, TYPE_LABEL } from "../fileMeta.jsx";
import { useAccount } from "../account.jsx";
import { useViewerChrome } from "../viewerChrome.jsx";
import {
  loadItem,
  openPdfSource,
  peekCached,
  peekItem,
  preloadPdfViewer,
  remember,
} from "../itemData.js";

// pdf.js is a sizeable library, so it is only fetched for someone actually
// opening a PDF — video and image views never pay for it.
const PdfViewer = lazy(preloadPdfViewer);

// Everything a PDF needs is started together, the moment we know it is one,
// rather than one step after another: the viewer code and the file itself.
function startPdf(item) {
  if (item?.type !== "pdf") return;
  preloadPdfViewer().catch(() => {});
  openPdfSource(item.id);
}

const TYPE_HEADING = { pdf: "PDF document", img: "Image", mp4: "Video", video: "Video" };

export default function ItemViewer() {
  const { itemId } = useParams();
  const { user, ready, openLogin } = useAccount();
  const { setHideSignup } = useViewerChrome();
  const location = useLocation();
  // Coming from a list, the file's details are already known, so the page
  // can be drawn at once instead of waiting for another request.
  const known = () => {
    const fromList = location.state?.item;
    return (fromList?.id === itemId ? fromList : null) || peekItem(itemId);
  };
  const [item, setItem] = useState(known);
  const [backTo, setBackTo] = useState(() => peekCached(`back:${itemId}`) || "/");
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [mediaState, setMediaState] = useState("loading"); // loading | ready | error

  useEffect(() => {
    let active = true;
    const already = known();
    setItem(already);
    setError("");
    setDownloadError("");
    setBackTo(peekCached(`back:${itemId}`) || "/");
    setMediaState("loading");
    // Started once per file: the viewer takes over the download it begins.
    let pdfStarted = false;
    const startPdfOnce = (candidate) => {
      if (pdfStarted || candidate?.type !== "pdf") return;
      pdfStarted = true;
      startPdf(candidate);
    };
    startPdfOnce(already);

    // Send "Back" to the list this file came from rather than the home page.
    const findBack = (subsectionId) => {
      if (!subsectionId || peekCached(`back:${itemId}`)) return;
      api.getSubsection(subsectionId)
        .then((sub) => {
          if (!sub?.section_id) return;
          const path = remember(`back:${itemId}`, `/s/${sub.section_id}/ss/${sub.id}`);
          if (active) setBackTo(path);
        })
        .catch(() => {});
    };
    findBack(already?.subsection_id);

    // Always confirm with the server: it is what says the file still exists
    // and is public, and it fills in details a list may not have had.
    loadItem(itemId)
      .then((loaded) => {
        if (!active) return;
        setItem(loaded);
        startPdfOnce(loaded);
        findBack(loaded?.subsection_id);
      })
      .catch((e) => active && setError(e.message));

    return () => {
      active = false;
    };
  }, [itemId]);

  useEffect(() => {
    const isPdfItem = item?.type === "pdf";
    setHideSignup(isPdfItem);
    return () => setHideSignup(false);
  }, [item?.type, setHideSignup]);

  const doDownload = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      const { downloadUrl } = await api.startDownload(itemId);
      window.location.href = downloadUrl;
    } catch (e) {
      // Signed out meanwhile, or the session ran out: sign in, then carry on.
      if (e.status === 401) openLogin(doDownload);
      else setDownloadError("The download could not start. Please try again.");
    } finally {
      // The browser stays on this page while the file saves.
      window.setTimeout(() => setDownloading(false), 1500);
    }
  };

  const handleDownloadClick = () => {
    if (ready && !user) openLogin(doDownload);
    else doDownload();
  };

  if (error) {
    return (
      <div className="page viewer-shell">
        <TopBar title="Not found" backTo="/" />
        <main className="viewer-main">
          <ErrorState
            title="This file could not be found"
            text="The file may have been deleted or is currently private."
          >
            <Link to="/" className="btn btn-primary">
              Go to home
            </Link>
          </ErrorState>
        </main>
        <Watermark />
      </div>
    );
  }

  if (!item) {
    return (
      <div className="page viewer-shell item-page">
        <TopBar title="Loading…" backTo="/" />
        <main className="viewer-main" aria-busy="true">
          <span className="sr-only" role="status">Loading file…</span>
          <div className="file-card" aria-hidden="true">
            <span className="skeleton-block skeleton-icon" />
            <span className="skeleton-lines">
              <span className="skeleton-block skeleton-line" />
              <span className="skeleton-block skeleton-line skeleton-line-short" />
            </span>
          </div>
          <div className="viewer-stage viewer-stage-placeholder is-loading" aria-hidden="true" />
        </main>
        <Watermark />
      </div>
    );
  }

  const viewUrl = getViewPath(item);
  const isPdf = item.type === "pdf";
  const isVideo = item.type === "mp4" || item.type === "video";
  const typeLabel = TYPE_LABEL[item.type] || "File";
  const sizeLabel = formatBytes(item.size);
  const fileName = item.original_name && item.original_name !== item.title ? item.original_name : "";

  return (
    <div className="page viewer-shell item-page">
      <TopBar title={item.title} backTo={backTo} />
      <main className="viewer-main">
        <section className="file-card" aria-label="File details">
          <span className={`menu-card-icon menu-card-icon-${item.type}`}>
            <Icon name={item.type} size={20} />
          </span>
          <div className="file-card-info">
            {/* The page heading already shows the title, so this card shows the file itself. */}
            <h2 className="file-card-title">{fileName || TYPE_HEADING[item.type] || "File"}</h2>
            <p className="file-card-meta">
              <span className="file-chip">{typeLabel}</span>
              {sizeLabel && <span>{sizeLabel}</span>}
            </p>
          </div>
          <div className="viewer-toolbar">
            {/* Only one way to get the file out of the viewer: the tracked,
               emailed Download button below. No raw-URL / new-tab shortcut. */}
            <button
              type="button"
              className="btn btn-primary btn-with-icon btn-download"
              onClick={handleDownloadClick}
              disabled={downloading}
              aria-label={`Download ${item.title}${sizeLabel ? ` (${sizeLabel})` : ""}`}
            >
              <Icon name="download" size={14} />
              {downloading ? "Preparing…" : "Download"}
              {sizeLabel && !downloading && <span className="btn-size">{sizeLabel}</span>}
            </button>
          </div>
          {downloadError && (
            <p className="slip-error download-error" role="alert">
              {downloadError}
            </p>
          )}
        </section>

        {isPdf ? (
          <div className="viewer-stage pdf-stage">
            <Suspense
              fallback={
                <div className="pdf-loading-card" role="status">
                  <span className="pdf-loading-spinner" aria-hidden="true" />
                  PDF is loading…
                </div>
              }
            >
              <PdfViewer
                itemId={item.id}
                title={item.title}
                onReady={() => setMediaState("ready")}
                onError={() => setMediaState("error")}
              />
            </Suspense>
          </div>
        ) : isVideo ? (
          <div className="viewer-stage video-frame">
            <VideoPlayer
              src={viewUrl}
              title={item.title}
              onReady={() => setMediaState("ready")}
              onError={() => setMediaState("error")}
            />
          </div>
        ) : (
          <div className={`viewer-stage img-frame ${mediaState === "loading" ? "is-loading" : ""}`}>
            {mediaState === "error" ? (
              <p className="viewer-media-error" role="alert">
                The image could not load. Try the Download button instead.
              </p>
            ) : (
              <img
                src={viewUrl}
                alt={item.title}
                onContextMenu={(e) => e.preventDefault()}
                onLoad={() => setMediaState("ready")}
                onError={() => setMediaState("error")}
              />
            )}
          </div>
        )}
      </main>
      {!isPdf && <Watermark />}
    </div>
  );
}
