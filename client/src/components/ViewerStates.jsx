import { Icon } from "../fileMeta.jsx";

// Placeholder cards shown while a list loads, so the page keeps its shape.
export function SkeletonGrid({ count = 6, label = "Loading…" }) {
  return (
    <div className="button-grid" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton-card" aria-hidden="true">
          <span className="skeleton-block skeleton-icon" />
          <span className="skeleton-lines">
            <span className="skeleton-block skeleton-line" />
            <span className="skeleton-block skeleton-line skeleton-line-short" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ title, text, icon = "empty", children }) {
  return (
    <div className="state-card">
      <span className="state-icon">
        <Icon name={icon} size={26} />
      </span>
      <h2 className="state-title">{title}</h2>
      {text && <p className="state-text">{text}</p>}
      {children}
    </div>
  );
}

export function ErrorState({ title = "Load nahi ho paya", text, onRetry, children }) {
  return (
    <div className="state-card state-card-error" role="alert">
      <span className="state-icon">
        <Icon name="alert" size={26} />
      </span>
      <h2 className="state-title">{title}</h2>
      {text && <p className="state-text">{text}</p>}
      {onRetry && (
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          Dobara try karo
        </button>
      )}
      {children}
    </div>
  );
}
