import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import TopBar from "../components/TopBar.jsx";
import Watermark from "../components/Watermark.jsx";
import { EmptyState, ErrorState, SkeletonGrid } from "../components/ViewerStates.jsx";
import { Icon } from "../fileMeta.jsx";

export default function ViewerHome() {
  const [sections, setSections] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    setSections(null);
    api.getSections()
      .then((data) => setSections(data || []))
      .catch((err) => setError(err.message || "Something went wrong"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="page viewer-shell">
      <TopBar title="Keep In Box" />
      <main className="viewer-main" aria-busy={sections === null && !error}>
        <div className="list-heading">
          <h2>Sections</h2>
          {sections?.length > 0 && <span className="list-count">{sections.length}</span>}
        </div>
        {error ? (
          <ErrorState text={error} onRetry={load} />
        ) : sections === null ? (
          <SkeletonGrid label="Loading sections…" />
        ) : sections.length === 0 ? (
          <EmptyState
            title="There are no sections yet"
            text="Add the first section from the Admin Panel, and it will appear here."
          />
        ) : (
          <div className="button-grid">
            {sections.map((s) => (
              <Link key={s.id} to={`/s/${s.id}`} className="menu-btn menu-card">
                <span className="menu-card-icon">
                  <Icon name="folder" />
                </span>
                <span className="menu-card-body">
                  <span className="menu-card-title">{s.title}</span>
                  <span className="menu-btn-tag">Section</span>
                </span>
                <span className="menu-card-chevron" aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        )}
      </main>
      <Watermark />
    </div>
  );
}
