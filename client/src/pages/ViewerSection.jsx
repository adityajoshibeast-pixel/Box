import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import TopBar from "../components/TopBar.jsx";
import Watermark from "../components/Watermark.jsx";
import { EmptyState, ErrorState, SkeletonGrid } from "../components/ViewerStates.jsx";
import { Icon } from "../fileMeta.jsx";

export default function ViewerSection() {
  const { sectionId } = useParams();
  const [subsections, setSubsections] = useState(null);
  const [sectionTitle, setSectionTitle] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    let active = true;
    setError("");
    setSubsections(null);
    api.getSubsections(sectionId)
      .then((data) => active && setSubsections(data || []))
      .catch((err) => active && setError(err.message || "Something went wrong"));
    api.getSection(sectionId)
      .then((section) => active && setSectionTitle(section.title))
      .catch((err) => console.error("Section load failed:", err));
    return () => {
      active = false;
    };
  }, [sectionId]);

  useEffect(() => load(), [load]);

  return (
    <div className="page viewer-shell">
      <TopBar title={sectionTitle || "Section"} backTo="/" />
      <main className="viewer-main" aria-busy={subsections === null && !error}>
        <div className="list-heading">
          <h2>Subsections</h2>
          {subsections?.length > 0 && <span className="list-count">{subsections.length}</span>}
        </div>
        {error ? (
          <ErrorState text={error} onRetry={load} />
        ) : subsections === null ? (
          <SkeletonGrid label="Subsections load ho rahe hain…" />
        ) : subsections.length === 0 ? (
          <EmptyState
            title="Is section me abhi kuch nahi hai"
            text="Jaise hi yahan kuch add hoga, woh is page par dikhega."
          >
            <Link to="/" className="btn btn-ghost">
              Sab sections dekho
            </Link>
          </EmptyState>
        ) : (
          <div className="button-grid">
            {subsections.map((ss) => (
              <Link key={ss.id} to={`/s/${sectionId}/ss/${ss.id}`} className="menu-btn menu-card">
                <span className="menu-card-icon">
                  <Icon name="folder" />
                </span>
                <span className="menu-card-body">
                  <span className="menu-card-title">{ss.title}</span>
                  <span className="menu-btn-tag">Subsection</span>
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
