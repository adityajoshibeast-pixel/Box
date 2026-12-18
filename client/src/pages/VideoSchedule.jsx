import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";

export default function VideoSchedule() {
  const navigate = useNavigate();
  const [authed, setAuthed] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [previewId, setPreviewId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.getScheduledItems();
      setItems(data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api.checkAuth()
      .then((r) => {
        if (!r?.authed) navigate("/admin/login");
        else {
          setAuthed(true);
          load();
        }
      })
      .catch(() => navigate("/admin/login"));
  }, [navigate, load]);

  if (authed !== true) {
    return <div className="page"><p className="hint">Checking access...</p></div>;
  }

  const now = new Date();

  return (
    <div className="page admin-page">
      <header className="admin-header">
        <h1>Video Schedule</h1>
        <div className="admin-header-actions">
          <a href="/admin" className="btn btn-ghost">Admin Panel</a>
          <button className="btn btn-ghost" onClick={load} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      <p className="hint">
        All scheduled videos/files that will automatically become public at the specified time.
      </p>

      {error && <p className="schedule-page-error" role="alert">{error}</p>}

      {!loading && items.length === 0 && (
        <div className="schedule-empty">
          <span className="schedule-empty-icon" aria-hidden="true">📅</span>
          <p>No scheduled items right now.</p>
          <p className="hint">Go to the Admin Panel to schedule files for future publishing.</p>
        </div>
      )}

      {items.length > 0 && (
        <div className="schedule-list">
          {items.map((item) => {
            const scheduledAt = new Date(item.scheduled_publish_at);
            const isPast = scheduledAt <= now;
            const diffMs = scheduledAt - now;
            const timeLeft = isPast
              ? "Publishing soon..."
              : formatTimeLeft(diffMs);

            return (
              <article className={`schedule-card ${isPast ? "schedule-card-due" : ""}`} key={item.id}>
                <div className="schedule-card-top">
                  <div className="schedule-card-meta">
                    <span className="item-type-tag">{item.type}</span>
                    {item.section_title && (
                      <span className="schedule-breadcrumb">
                        {item.section_title}
                        {item.subsection_title && <> &rsaquo; {item.subsection_title}</>}
                      </span>
                    )}
                  </div>
                  <ScheduleActions item={item} onChanged={load} />
                </div>
                <h3 className="schedule-card-title">{item.title}</h3>
                {(item.type === "mp4" || item.type === "video") && (
                  <div className="schedule-preview">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setPreviewId((current) => current === item.id ? null : item.id)}
                      aria-expanded={previewId === item.id}
                      aria-controls={`scheduled-video-${item.id}`}
                    >
                      {previewId === item.id ? "Close preview" : "Preview video"}
                    </button>
                    <div
                      id={`scheduled-video-${item.id}`}
                      hidden={previewId !== item.id}
                    >
                      {previewId === item.id && (
                        <video
                          className="schedule-video-player"
                          controls
                          playsInline
                          preload="metadata"
                          src={api.getAdminItemPreviewUrl(item.id)}
                          title={`Preview: ${item.title}`}
                        >
                          Your browser does not support HTML video.
                        </video>
                      )}
                    </div>
                  </div>
                )}
                <div className="schedule-card-time">
                  <span className="schedule-card-date">
                    {scheduledAt.toLocaleDateString("en-US", {
                      weekday: "short",
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                    {" at "}
                    {scheduledAt.toLocaleTimeString("en-US", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span className={`schedule-card-countdown ${isPast ? "schedule-card-countdown-due" : ""}`}>
                    {timeLeft}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ScheduleActions({ item, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("");
  const [message, setMessage] = useState("");

  const cancel = async () => {
    if (!confirm(`Cancel schedule for "${item.title}"?`)) return;
    setBusy(true);
    setMessage("");
    try {
      await api.scheduleItem(item.id, null);
      onChanged();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reschedule = async (event) => {
    const val = event.target.value;
    if (!val) return;
    if (val === "custom") {
      setShowCustom(true);
      event.target.value = "";
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const isMinuteTest = val === "minute";
      await api.scheduleItem(item.id, isMinuteTest ? { minutes: 1 } : Number(val));
      onChanged();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  };

  const submitCustom = async (e) => {
    e.preventDefault();
    if (!customDate || !customTime) {
      setMessage("Please select both date and time.");
      return;
    }
    const dateObj = new Date(`${customDate}T${customTime}`);
    if (isNaN(dateObj.getTime()) || dateObj <= new Date()) {
      setMessage("Please select a future date and time.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      await api.scheduleItem(item.id, { date: dateObj.toISOString() });
      setShowCustom(false);
      setCustomDate("");
      setCustomTime("");
      onChanged();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="schedule-actions">
      <select
        className="schedule-select"
        defaultValue=""
        onChange={reschedule}
        disabled={busy}
        aria-label={`Reschedule ${item.title}`}
      >
        <option value="" disabled>Reschedule...</option>
        <option value="minute">In 1 minute (test)</option>
        {Array.from({ length: 7 }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>In {d} {d === 1 ? "day" : "days"}</option>
        ))}
        <option value="custom">Custom date & time...</option>
      </select>
      <button
        className="schedule-cancel"
        type="button"
        onClick={cancel}
        disabled={busy}
      >
        Cancel
      </button>
      {showCustom && (
        <form className="schedule-custom-form" onSubmit={submitCustom}>
          <input
            type="date"
            value={customDate}
            onChange={(e) => setCustomDate(e.target.value)}
            min={new Date().toISOString().slice(0, 10)}
            required
            disabled={busy}
          />
          <input
            type="time"
            value={customTime}
            onChange={(e) => setCustomTime(e.target.value)}
            required
            disabled={busy}
          />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Set
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => { setShowCustom(false); setCustomDate(""); setCustomTime(""); }}
          >
            Cancel
          </button>
        </form>
      )}
      {message && <span className="schedule-action-msg" role="status">{message}</span>}
    </div>
  );
}

function formatTimeLeft(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return "Less than a minute";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours < 24) return `${hours}h ${remainingMinutes}m`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return `${days}d ${remainingHours}h`;
}
