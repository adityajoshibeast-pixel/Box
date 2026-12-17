import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import TopBar from "../components/TopBar.jsx";
import Watermark from "../components/Watermark.jsx";
import { EmptyState, ErrorState, SkeletonGrid } from "../components/ViewerStates.jsx";
import { formatBytes, getLinkHost, Icon, TYPE_LABEL } from "../fileMeta.jsx";

export default function ViewerSubsection() {
  const { sectionId, subsectionId } = useParams();
  const [items, setItems] = useState(null);
  const [subTitle, setSubTitle] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    setItems(null);

    const refreshItems = (isFirstLoad) => {
      api.getItems(subsectionId)
        .then((nextItems) => {
          if (!active) return;
          setItems(nextItems || []);
          setError("");
        })
        .catch((err) => {
          console.error("Items refresh failed:", err);
          // A failed background refresh keeps the list that is already shown.
          if (active && isFirstLoad) setError(err.message || "Something went wrong");
        });
    };

    refreshItems(true);
    api.getSubsection(subsectionId)
      .then((subsection) => active && setSubTitle(subsection.title))
      .catch((err) => console.error("Subsection load failed:", err));

    // Scheduled files become public on their own, so keep the list fresh.
    const timer = window.setInterval(() => refreshItems(false), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sectionId, subsectionId, attempt]);

  return (
    <div className="page viewer-shell">
      <TopBar title={subTitle || "Items"} backTo={`/s/${sectionId}`} />
      <main className="viewer-main" aria-busy={items === null && !error}>
        <div className="list-heading">
          <h2>Files &amp; links</h2>
          {items?.length > 0 && <span className="list-count">{items.length}</span>}
        </div>
        {error ? (
          <ErrorState text={error} onRetry={() => setAttempt((n) => n + 1)} />
        ) : items === null ? (
          <SkeletonGrid label="Items load ho rahe hain…" />
        ) : items.length === 0 ? (
          <EmptyState
            title="Yahan abhi kuch nahi hai"
            text="Naye PDF, video, image ya link add hote hi yahan dikhenge."
          >
            <Link to={`/s/${sectionId}`} className="btn btn-ghost">
              Wapas jao
            </Link>
          </EmptyState>
        ) : (
          <div className="button-grid">
            {items.map((it) => (
              <ItemCard key={it.id} item={it} />
            ))}
          </div>
        )}
      </main>
      <Watermark />
    </div>
  );
}

function ItemCard({ item }) {
  const label = TYPE_LABEL[item.type] || "File";
  const isLink = item.type === "link";
  const detail = isLink ? getLinkHost(item.url) : formatBytes(item.size);

  const content = (
    <>
      <span className={`menu-card-icon menu-card-icon-${isLink ? "link" : item.type}`}>
        <Icon name={item.type} />
      </span>
      <span className="menu-card-body">
        <span className="menu-card-title">{item.title}</span>
        <span className="menu-btn-tag">
          {label}
          {detail && <span className="menu-card-detail"> · {detail}</span>}
        </span>
      </span>
      {isLink ? (
        <Icon name="external" size={18} className="menu-card-chevron" />
      ) : (
        <span className="menu-card-chevron" aria-hidden="true">›</span>
      )}
    </>
  );

  if (isLink) {
    return (
      <a className="menu-btn menu-card" href={item.url} target="_blank" rel="noopener noreferrer">
        {content}
        <span className="sr-only"> (naye tab me khulega)</span>
      </a>
    );
  }

  return (
    <Link className="menu-btn menu-card" to={`/item/${item.id}`}>
      {content}
    </Link>
  );
}
