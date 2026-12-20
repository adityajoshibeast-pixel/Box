import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import TopBar from "../components/TopBar.jsx";
import Watermark from "../components/Watermark.jsx";
import { EmptyState, ErrorState, SkeletonGrid } from "../components/ViewerStates.jsx";
import { Icon } from "../fileMeta.jsx";
import { peekCached, remember } from "../itemData.js";
import { warmSubsection } from "../warm.js";

export default function ViewerSection() {
  const { sectionId } = useParams();
  const [subsections, setSubsections] = useState(() => peekCached(`subsections:${sectionId}`) ?? null);
  const [sectionTitle, setSectionTitle] = useState(() => peekCached(`sectionTitle:${sectionId}`) || "");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    let active = true;
    setError("");
    // Keep showing the copy from earlier in this visit while it refreshes.
    const cached = peekCached(`subsections:${sectionId}`) ?? null;
    setSubsections(cached);
    setSectionTitle(peekCached(`sectionTitle:${sectionId}`) || "");
    api.getSubsections(sectionId)
      .then((data) => {
        const list = remember(`subsections:${sectionId}`, data || []);
        if (active) setSubsections(list);
      })
      .catch((err) => active && !cached && setError(err.message || "Something went wrong"));
    api.getSection(sectionId)
      .then((section) => {
        remember(`sectionTitle:${sectionId}`, section.title);
        if (active) setSectionTitle(section.title);
      })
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
          <SkeletonGrid label="Loading subsections…" />
        ) : subsections.length === 0 ? (
          <EmptyState
            title="There is nothing in this section yet"
            text="Newly added content will appear on this page."
          >
            <Link to="/" className="btn btn-ghost">
              View all sections
            </Link>
          </EmptyState>
        ) : (
          <div className="button-grid">
            {subsections.map((ss) => (
              <Link
                key={ss.id}
                to={`/s/${sectionId}/ss/${ss.id}`}
                className="menu-btn menu-card"
                onPointerEnter={() => warmSubsection(ss)}
                onFocus={() => warmSubsection(ss)}
                onPointerDown={() => warmSubsection(ss)}
              >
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
