import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { STORAGE_OPTIONS, UploadCancelledError, uploadToStorage } from "../r2Upload.js";
import { api } from "../api.js";
import { formatBytes, getStorage, Icon } from "../fileMeta.jsx";

// Lets any part of the admin tree pop a short message.
const ToastContext = createContext(() => {});
const StorageContext = createContext({ providers: [], refresh: () => {} });

// Storage budgets use decimal GB, matching provider pricing units.
const formatStorage = (bytes) => bytes == null ? "—" : `${(bytes / 1e9).toLocaleString("en-US", { maximumFractionDigits: 3 })} GB`;

function StorageOverview({ providers, loading, error, refresh }) {
  return (
    <section className="storage-overview" aria-label="Cloud storage usage">
      <div className="storage-heading">
        <h2>Storage overview</h2>
        <button type="button" className="btn btn-ghost" disabled={loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh usage"}</button>
      </div>
      {error && <p className="storage-caption" role="alert">{error}</p>}
      <div className="storage-grid">
        {Object.entries(STORAGE_OPTIONS).map(([id, option]) => {
          const usage = providers.find((provider) => provider.id === id);
          const known = usage?.status === "ok";
          const percent = known ? Math.min(100, (usage.usedBytes / usage.budgetBytes) * 100) : 0;
          return (
            <article className={`storage-card storage-card-${id}`} key={id}>
              <div className="storage-card-title"><span className="storage-dot" />{option.label}</div>
              {known ? <>
                <strong className="storage-remaining">{formatStorage(usage.remainingBytes)} left</strong>
                <div className="storage-track" role="progressbar" aria-label={`${option.label} storage budget used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><span style={{ width: `${percent}%` }} /></div>
                <div className="storage-details"><span>{formatStorage(usage.usedBytes)} used</span><span>{formatStorage(usage.budgetBytes)} budget</span></div>
                {usage.usedBytes > usage.budgetBytes && <span className="storage-warning">Over budget — additional charges may apply.</span>}
              </> : <p className="storage-caption">{usage?.status === "not_configured" ? "Not configured" : loading ? "Checking bucket usage…" : "Usage unavailable — refresh or check storage permissions."}</p>}
            </article>
          );
        })}
      </div>
      <p className="storage-caption">Current bucket usage vs. reference budget, not an account-wide billing quota. Backblaze usage includes retained file versions.</p>
    </section>
  );
}

function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(onClose, toast.kind === "error" ? 9000 : 5000);
    return () => window.clearTimeout(timer);
  }, [toast, onClose]);

  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      {toast && (
        <div className={`toast toast-${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
          <span className="toast-mark" aria-hidden="true">{toast.kind === "error" ? "!" : "✓"}</span>
          <span className="toast-text">{toast.message}</span>
          <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss message">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [authed, setAuthed] = useState(null);
  const [sections, setSections] = useState([]);
  const [openSection, setOpenSection] = useState(null);
  const [openSubsection, setOpenSubsection] = useState(null);
  const [toast, setToast] = useState(null);
  const [providers, setProviders] = useState([]);
  const [storageLoading, setStorageLoading] = useState(false);
  const [storageError, setStorageError] = useState("");
  const storageRequest = useRef(0);

  const refreshStorage = useCallback(async () => {
    const request = ++storageRequest.current;
    setStorageLoading(true);
    setStorageError("");
    try {
      const data = await api.getStorageUsage();
      if (request === storageRequest.current) setProviders(data.providers || []);
    } catch (err) {
      if (request === storageRequest.current) {
        setProviders([]);
        setStorageError(`Could not read storage usage: ${err.message}`);
      }
    } finally {
      if (request === storageRequest.current) setStorageLoading(false);
    }
  }, []);

  const showToast = useCallback((message, kind = "success") => {
    setToast({ message, kind, id: Date.now() });
  }, []);
  const closeToast = useCallback(() => setToast(null), []);

  const loadSections = useCallback(async () => {
    try {
      // Public navigation responses are CDN-cached briefly. The admin must
      // always see the current database state immediately after an edit.
      const data = await api.getSections({ cache: "no-store" });
      setSections(data || []);
    } catch (err) {
      console.error("Failed to load sections in admin:", err);
    }
  }, []);

  useEffect(() => {
    api.checkAuth()
      .then((r) => {
        if (!r?.authed) navigate("/admin/login");
        else {
          setAuthed(true);
          loadSections();
          refreshStorage();
        }
      })
      .catch((err) => {
        console.error("Auth check failed:", err);
        navigate("/admin/login");
      });
  }, [navigate, loadSections, refreshStorage]);

  // A file dropped outside the upload area would otherwise make the browser
  // open it, leaving the admin panel (and killing any upload in progress).
  useEffect(() => {
    const ignoreStrayDrop = (event) => {
      if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", ignoreStrayDrop);
    window.addEventListener("drop", ignoreStrayDrop);
    return () => {
      window.removeEventListener("dragover", ignoreStrayDrop);
      window.removeEventListener("drop", ignoreStrayDrop);
    };
  }, []);

  if (authed !== true) return <div className="page"><p className="hint">Checking access…</p></div>;

  const logout = async () => {
    await api.logout();
    navigate("/admin/login");
  };

  return (
    <ToastContext.Provider value={showToast}>
    <StorageContext.Provider value={{ providers, refresh: refreshStorage }}>
    <div className="page admin-page">
      <header className="admin-header">
        <h1>Admin Panel</h1>
        <div className="admin-header-actions">
          <a href="/admin/schedule" className="btn btn-ghost">
            Schedule
          </a>
          <a href="/" target="_blank" rel="noreferrer" className="btn btn-ghost">
            View site
          </a>
          <button className="btn btn-ghost" onClick={logout}>
            Logout
          </button>
        </div>
      </header>

      <StorageOverview providers={providers} loading={storageLoading} error={storageError} refresh={refreshStorage} />

      <p className="hint">
        Sections are the buttons on the initial page. Each section contains subsections, and each
        subsection contains items (link, PDF, or image).
      </p>

      <NewThingForm placeholder="New section name" onAdd={async (title) => { await api.createSection(title); loadSections(); }} />

      <div className="tree">
        {sections.map((s) => (
          <SectionBlock
            key={s.id}
            section={s}
            isOpen={openSection === s.id}
            onToggle={() => setOpenSection(openSection === s.id ? null : s.id)}
            onChanged={loadSections}
            openSubsection={openSubsection}
            setOpenSubsection={setOpenSubsection}
          />
        ))}
      </div>
      <Toast toast={toast} onClose={closeToast} />
    </div>
    </StorageContext.Provider>
    </ToastContext.Provider>
  );
}

function NewThingForm({ placeholder, onAdd, small }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    try {
      await onAdd(value.trim());
      setValue("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className={`inline-form ${small ? "inline-form-small" : ""}`} onSubmit={submit}>
      <input type="text" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn btn-primary" type="submit" disabled={busy}>
        Add
      </button>
    </form>
  );
}

function SectionBlock({ section, isOpen, onToggle, onChanged, openSubsection, setOpenSubsection }) {
  const { refresh } = useContext(StorageContext);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(section.title);
  const [subsections, setSubsections] = useState([]);

  const loadSubs = useCallback(async () => {
    setSubsections(await api.getSubsections(section.id, { cache: "no-store" }));
  }, [section.id]);

  useEffect(() => {
    if (isOpen) loadSubs();
  }, [isOpen, loadSubs]);

  const saveTitle = async () => {
    if (title.trim() && title !== section.title) await api.updateSection(section.id, title.trim());
    setEditing(false);
    onChanged();
  };

  const remove = async () => {
    if (!confirm(`Delete section "${section.title}" and everything inside it?`)) return;
    await api.deleteSection(section.id);
    onChanged();
    refresh();
  };

  return (
    <div className="tree-node">
      <div className="tree-row">
        <button
          className="tree-toggle"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-label={`${isOpen ? "Collapse" : "Expand"} ${title}`}
        >
          <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
        </button>
        {editing ? (
          <input
            className="inline-edit"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => e.key === "Enter" && saveTitle()}
            aria-label="Rename"
            autoFocus
          />
        ) : (
          <span
            className="tree-label"
            role="button"
            tabIndex={0}
            title="Rename"
            onClick={() => setEditing(true)}
            onKeyDown={(e) => e.key === "Enter" && setEditing(true)}
          >
            {section.title}
          </span>
        )}
        <div className="tree-actions">
          <button className="icon-btn" onClick={async () => { await api.reorderSection(section.id, "up"); onChanged(); }} title="Move up" aria-label={`Move ${section.title} up`}>
            ↑
          </button>
          <button className="icon-btn" onClick={async () => { await api.reorderSection(section.id, "down"); onChanged(); }} title="Move down" aria-label={`Move ${section.title} down`}>
            ↓
          </button>
          <button className="icon-btn danger" onClick={remove} title="Delete" aria-label={`Delete ${section.title}`}>
            ✕
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="tree-children">
          <NewThingForm
            small
            placeholder="New subsection name"
            onAdd={async (t) => { await api.createSubsection(section.id, t); loadSubs(); }}
          />
          {subsections.map((ss) => (
            <SubsectionBlock
              key={ss.id}
              subsection={ss}
              isOpen={openSubsection === ss.id}
              onToggle={() => setOpenSubsection(openSubsection === ss.id ? null : ss.id)}
              onChanged={loadSubs}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SubsectionBlock({ subsection, isOpen, onToggle, onChanged }) {
  const { refresh } = useContext(StorageContext);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(subsection.title);
  const [items, setItems] = useState([]);

  const loadItems = useCallback(async () => {
    try {
      setItems(await api.getAdminItems(subsection.id));
    } catch (error) {
      console.error("Admin items refresh failed:", error);
    }
  }, [subsection.id]);

  useEffect(() => {
    if (!isOpen) return undefined;
    loadItems();
    // 60 s is sufficient for scheduled-publish test (1-minute) to surface
    // within one poll cycle, without generating excessive API traffic.
    const timer = window.setInterval(loadItems, 60_000);
    return () => window.clearInterval(timer);
  }, [isOpen, loadItems]);

  const saveTitle = async () => {
    if (title.trim() && title !== subsection.title) await api.updateSubsection(subsection.id, title.trim());
    setEditing(false);
    onChanged();
  };

  const remove = async () => {
    if (!confirm(`Delete subsection "${subsection.title}" and its items?`)) return;
    await api.deleteSubsection(subsection.id);
    onChanged();
    refresh();
  };

  return (
    <div className="tree-node tree-node-nested">
      <div className="tree-row">
        <button
          className="tree-toggle"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-label={`${isOpen ? "Collapse" : "Expand"} ${title}`}
        >
          <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
        </button>
        {editing ? (
          <input
            className="inline-edit"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => e.key === "Enter" && saveTitle()}
            aria-label="Rename"
            autoFocus
          />
        ) : (
          <span
            className="tree-label"
            role="button"
            tabIndex={0}
            title="Rename"
            onClick={() => setEditing(true)}
            onKeyDown={(e) => e.key === "Enter" && setEditing(true)}
          >
            {subsection.title}
          </span>
        )}
        <div className="tree-actions">
          <button className="icon-btn" title="Move up" aria-label={`Move ${subsection.title} up`} onClick={async () => { await api.reorderSubsection(subsection.id, "up"); onChanged(); }}>↑</button>
          <button className="icon-btn" title="Move down" aria-label={`Move ${subsection.title} down`} onClick={async () => { await api.reorderSubsection(subsection.id, "down"); onChanged(); }}>↓</button>
          <button className="icon-btn danger" title="Delete" aria-label={`Delete ${subsection.title}`} onClick={remove}>✕</button>
        </div>
      </div>

      {isOpen && (
        <div className="tree-children">
          <NewItemForm subsectionId={subsection.id} onAdded={loadItems} />
          {items.map((it) => (
            <ItemRow key={it.id} item={it} onChanged={loadItems} />
          ))}
        </div>
      )}
    </div>
  );
}

const ACCEPT_BY_TYPE = {
  pdf: "application/pdf,.pdf",
  img: "image/*",
  mp4: "video/mp4,video/*",
  video: "video/mp4,video/*",
};

const FILE_KIND_LABEL = { pdf: "PDF", img: "image", mp4: "video", video: "video" };

// Works out which item type a picked / dropped file belongs to.
function detectFileType(file) {
  const mime = file.type || "";
  const name = file.name.toLowerCase();
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("image/")) return "img";
  if (mime.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv)$/.test(name)) return "mp4";
  return null;
}

function NewItemForm({ subsectionId, onAdded }) {
  const showToast = useContext(ToastContext);
  const { providers, refresh } = useContext(StorageContext);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("link");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState(null);
  const [storage, setStorage] = useState("");
  const selectedProvider = providers.find((provider) => provider.id === storage);
  const [publishChoice, setPublishChoice] = useState("public");
  const [showCustomSchedule, setShowCustomSchedule] = useState(false);
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // { percent, loaded, total }
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const abortRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragDepth = useRef(0);
  const fileInputId = useId();
  // Guards against a double submit (double-click / double-Enter before the
  // disabled attribute re-renders) starting a second, concurrent upload that
  // would stomp the first one's progress back down to 0%.
  const submittingRef = useRef(false);

  // Leaving the form (e.g. collapsing the subsection) stops a running upload
  // instead of letting it finish with nowhere to report to.
  useEffect(() => () => abortRef.current?.abort(), []);

  const chooseFile = (picked) => {
    setError("");
    setNotice("");
    if (!picked) return setFile(null);
    const detected = detectFileType(picked);
    if (!detected) {
      setFile(null);
      return setError("Only PDF, image, or video files can be uploaded.");
    }
    if (picked.size > STORAGE_OPTIONS.r2.maxUploadBytes) {
      setFile(null);
      return setError(`The file is ${formatBytes(picked.size)}. The maximum size per upload is 5 GB.`);
    }
    // Dropping a video while "PDF" is selected switches the type to match.
    if (detected !== type && !(detected === "mp4" && type === "video")) setType(detected);
    setFile(picked);
  };

  const changeType = (nextType) => {
    setType(nextType);
    setError("");
    if (file && nextType !== "link" && detectFileType(file) !== nextType) setFile(null);
  };

  const onDragEnter = (e) => {
    e.preventDefault();
    if (busy) return;
    dragDepth.current += 1;
    setDragActive(true);
  };
  const onDragLeave = (e) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };
  const onDrop = (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (busy) return;
    const dropped = e.dataTransfer?.files;
    if (!dropped?.length) return;
    chooseFile(dropped[0]);
    if (dropped.length > 1) setNotice("Only one file can be selected at a time. The first file was selected.");
  };

  const cancelUpload = () => abortRef.current?.abort();

  const submit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError("");
    setNotice("");
    setProgress(null);
    if (!title.trim()) return setError("A title is required.");
    if (type === "link" && !url.trim()) return setError("A URL is required.");
    if (type !== "link" && !file) return setError("Choose a file.");
    if (type !== "link" && !storage) return setError("Select a storage provider.");
    if (type !== "link" && selectedProvider?.configured === false) return setError(`${STORAGE_OPTIONS[storage].label} is not configured.`);

    submittingRef.current = true;
    setBusy(true);
    try {
      let created;
      let publicationFields;
      if (showCustomSchedule && customDate && customTime) {
        const scheduledDate = new Date(`${customDate}T${customTime}`);
        if (isNaN(scheduledDate.getTime()) || scheduledDate <= new Date()) {
          setError("Please select a future date and time.");
          submittingRef.current = false;
          setBusy(false);
          return;
        }
        publicationFields = { visibility: "private", publish_at: scheduledDate.toISOString() };
      } else if (publishChoice === "schedule-minute") {
        publicationFields = { visibility: "private", publish_after_minutes: 1 };
      } else if (publishChoice.startsWith("schedule-")) {
        publicationFields = { visibility: "private", publish_after_days: Number(publishChoice.replace("schedule-", "")) };
      } else {
        publicationFields = { visibility: publishChoice };
      }
      if (type === "link") {
        created = await api.createItem(subsectionId, { title: title.trim(), type, url: url.trim() });
      } else {
        // Direct upload to the selected provider, without any fallback.
        const controller = new AbortController();
        abortRef.current = controller;
        setProgress({ percent: 0, loaded: 0, total: file.size });
        const { key } = await uploadToStorage(file, {
          storage,
          signal: controller.signal,
          onProgress: setProgress,
        });
        abortRef.current = null;
        setProgress({ percent: 100, loaded: file.size, total: file.size, saving: true });
        try {
          created = await api.createItem(subsectionId, {
            ...publicationFields,
            title: title.trim(),
            type,
            storage,
            key,
            original_name: file.name,
          });
        } catch (saveErr) {
          throw new Error(`The file was uploaded to ${STORAGE_OPTIONS[storage].label}, but the item could not be saved: ${saveErr.message}`);
        }
      }
      if (created?.notification?.withheld) {
        setNotice(
          created.scheduled_publish_at
            ? `The item is private and will become public on ${new Date(created.scheduled_publish_at).toLocaleString("en-US")}.`
            : "The item was added privately. No update email was sent."
        );
      } else if (created?.notification?.failed) {
        setNotice("The item was added, but the update emails could not be sent.");
      } else if (created?.notification?.skipped) {
        setNotice("The item was added. The update email service is not configured yet.");
      } else if (created?.notification?.sent > 0) {
        setNotice(`The item was added and ${created.notification.sent} update emails were sent.`);
      } else {
        setNotice("The item was added. There are no active subscribers.");
      }
      showToast(
        type === "link"
          ? `"${title.trim()}" was added.`
          : `"${title.trim()}" was uploaded to ${STORAGE_OPTIONS[storage].label}${created?.size ? ` (${formatBytes(created.size)})` : ""}.`
      );
      setTitle("");
      setUrl("");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setPublishChoice("public");
      setShowCustomSchedule(false);
      setCustomDate("");
      setCustomTime("");
      onAdded();
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        setNotice("The upload was cancelled. No item was added.");
      } else {
        setError(err.message);
        showToast(err.message, "error");
      }
    } finally {
      if (type !== "link") refresh();
      abortRef.current = null;
      submittingRef.current = false;
      setBusy(false);
      setProgress(null);
    }
  };

  const uploading = busy && progress !== null;

  // Closing or reloading the tab mid-upload would lose it, so ask first.
  useEffect(() => {
    if (!uploading) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  return (
    <form className="item-form" onSubmit={submit}>
      <input
        type="text"
        placeholder="Button text"
        aria-label="Item title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        disabled={busy}
      />
      <select aria-label="Item type" value={type} onChange={(e) => changeType(e.target.value)} disabled={busy}>
        <option value="link">Link</option>
        <option value="pdf">PDF</option>
        <option value="img">Image</option>
        <option value="mp4">MP4 Video</option>
      </select>
      {type === "link" && (
        <input
          type="url"
          placeholder="https://…"
          aria-label="Link URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy}
        />
      )}
      {type !== "link" && (
        <div className="storage-picker">
          <label htmlFor={`${fileInputId}-storage`}>Upload to</label>
          <select id={`${fileInputId}-storage`} value={storage} onChange={(e) => { setStorage(e.target.value); setError(""); }} disabled={busy} required>
            <option value="">Select storage provider</option>
            {Object.entries(STORAGE_OPTIONS).map(([id, option]) => {
              const usage = providers.find((provider) => provider.id === id);
              return <option key={id} value={id} disabled={usage?.configured === false}>{option.label}{usage?.status === "ok" ? ` — ${formatStorage(usage.remainingBytes)} left` : usage?.configured === false ? " — not configured" : ""}</option>;
            })}
          </select>
          {file && selectedProvider?.status === "ok" && file.size > selectedProvider.remainingBytes && <span className="storage-warning" role="status">This file exceeds the remaining reference budget; additional storage charges may apply.</span>}
        </div>
      )}
      {type !== "link" && (
        <>
          <select
            aria-label="Initial file visibility"
            value={publishChoice}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "custom") {
                setPublishChoice("public");
                setShowCustomSchedule(true);
              } else {
                setPublishChoice(v);
                setShowCustomSchedule(false);
              }
            }}
            disabled={busy}
          >
            <option value="public">Public now</option>
            <option value="private">Keep private</option>
            <option value="schedule-minute">Public in 1 minute (test)</option>
            {Array.from({ length: 7 }, (_, index) => index + 1).map((days) => (
              <option key={days} value={`schedule-${days}`}>
                Public in {days} {days === 1 ? "day" : "days"}
              </option>
            ))}
            <option value="custom">Custom date & time...</option>
          </select>
          {showCustomSchedule && (
            <div className="schedule-custom-form">
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                min={new Date().toISOString().slice(0, 10)}
                disabled={busy}
              />
              <input
                type="time"
                value={customTime}
                onChange={(e) => setCustomTime(e.target.value)}
                disabled={busy}
              />
              <button className="btn btn-ghost" type="button" onClick={() => { setShowCustomSchedule(false); setCustomDate(""); setCustomTime(""); }}>Cancel</button>
            </div>
          )}
        </>
      )}
      {type !== "link" && !uploading && (
        <div
          className={`dropzone ${dragActive ? "is-dragging" : ""} ${file ? "has-file" : ""}`}
          onDragEnter={onDragEnter}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <input
            ref={fileInputRef}
            id={fileInputId}
            className="dropzone-input"
            type="file"
            accept={ACCEPT_BY_TYPE[type]}
            onChange={(e) => chooseFile(e.target.files?.[0] || null)}
            disabled={busy}
          />
          <label className="dropzone-label" htmlFor={fileInputId}>
            <span className="dropzone-icon">
              <Icon name={file ? type : "upload"} size={22} />
            </span>
            {file ? (
              <span className="dropzone-text">
                <strong className="dropzone-filename">{file.name}</strong>
                <span>{formatBytes(file.size)} · click to change or drop another file</span>
              </span>
            ) : (
              <span className="dropzone-text">
                <strong>
                  {dragActive ? "Drop it here" : `Drag and drop the ${FILE_KIND_LABEL[type]} file here`}
                </strong>
                <span>or click to select · maximum 5 {storage === "r2" ? "GiB" : "GB"}</span>
              </span>
            )}
          </label>
          {file && (
            <button
              type="button"
              className="dropzone-clear"
              onClick={() => {
                setFile(null);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              aria-label={`Remove ${file.name}`}
            >
              ✕
            </button>
          )}
        </div>
      )}

      {uploading && (
        <div className="upload-progress">
          <div className="upload-progress-head">
            <span className="upload-progress-name" title={file?.name}>{file?.name}</span>
            <span className="upload-progress-numbers">
              {progress.saving
                ? "Upload complete — saving item…"
                : `${progress.percent}% · ${formatBytes(progress.loaded) || "0 MB"} / ${formatBytes(progress.total)}`}
            </span>
          </div>
          <div
            className="upload-progress-track"
            role="progressbar"
            aria-label={`${file?.name || "File"} upload progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            aria-valuetext={`${progress.percent}% — ${formatBytes(progress.loaded) || "0 MB"} of ${formatBytes(progress.total)}`}
          >
            <div className="upload-progress-bar" style={{ width: `${progress.percent}%` }} />
          </div>
          <button
            type="button"
            className="btn btn-ghost upload-cancel"
            onClick={cancelUpload}
            disabled={progress.saving}
          >
            Cancel upload
          </button>
        </div>
      )}

      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? (uploading ? (progress.saving ? "Saving…" : `Uploading ${progress.percent}%…`) : "Adding…") : "Add item"}
      </button>
      {error && <span className="slip-error" role="alert">{error}</span>}
      {notice && <span className="item-notice" role="status">{notice}</span>}
    </form>
  );
}

function ItemRow({ item, onChanged }) {
  const showToast = useContext(ToastContext);
  const { refresh } = useContext(StorageContext);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [showCustom, setShowCustom] = useState(false);
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("");
  const isFile = ["pdf", "img", "mp4", "video"].includes(item.type);
  const isPublic = item.visibility !== "private";
  const scheduledAt = item.scheduled_publish_at
    ? new Date(item.scheduled_publish_at)
    : null;

  const remove = async () => {
    if (!confirm(`Delete "${item.title}"?`)) return;
    try {
      await api.deleteItem(item.id);
      showToast(`"${item.title}" was deleted.`);
      onChanged();
      refresh();
    } catch (error) {
      setMessage(`Could not delete: ${error.message}`);
    }
  };

  const toggleVisibility = async () => {
    setBusy(true);
    setMessage("");
    try {
      const updated = await api.setItemVisibility(
        item.id,
        isPublic ? "private" : "public"
      );
      if (updated?.notification?.failed) {
        setMessage("It became public, but the update email was not sent.");
      } else if (!isPublic && updated?.notification?.sent > 0) {
        setMessage(`It became public; ${updated.notification.sent} update emails were sent.`);
      } else {
        setMessage(isPublic ? "The file is now private." : "The file is now public.");
      }
      onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  const setSchedule = async (event) => {
    const selection = event.target.value;
    if (!selection) return;
    if (selection === "custom") {
      setShowCustom(true);
      event.target.value = "";
      return;
    }
    const isMinuteTest = selection === "minute";
    const days = Number(selection);
    setBusy(true);
    setMessage("");
    try {
      const updated = await api.scheduleItem(
        item.id,
        isMinuteTest ? { minutes: 1 } : days
      );
      setMessage(
        `It will become public in ${isMinuteTest ? "1 minute" : `${days} ${days === 1 ? "day" : "days"}`} (${new Date(
          updated.scheduled_publish_at
        ).toLocaleString("en-US")}).`
      );
      onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  };

  const submitCustomSchedule = async (e) => {
    e.preventDefault();
    if (!customDate || !customTime) { setMessage("Please select both date and time."); return; }
    const dateObj = new Date(`${customDate}T${customTime}`);
    if (isNaN(dateObj.getTime()) || dateObj <= new Date()) { setMessage("Please select a future date and time."); return; }
    setBusy(true);
    setMessage("");
    try {
      const updated = await api.scheduleItem(item.id, { date: dateObj.toISOString() });
      setMessage(`Scheduled for ${new Date(updated.scheduled_publish_at).toLocaleString("en-US")}.`);
      setShowCustom(false);
      setCustomDate("");
      setCustomTime("");
      onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelSchedule = async () => {
    setBusy(true);
    setMessage("");
    try {
      await api.scheduleItem(item.id, null);
      setMessage("The schedule was cancelled; the file will remain private.");
      onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="item-admin-card">
      <div className="tree-row item-row">
        <span className="item-type-tag">{item.type}</span>
        {isFile && getStorage(item) && (
          <span className="item-type-tag" title="Storage">{STORAGE_OPTIONS[getStorage(item)]?.label || getStorage(item)}</span>
        )}
        <span className="tree-label">{item.title}</span>
        {isFile && item.size > 0 && <span className="item-size">{formatBytes(item.size)}</span>}
        {item.type === "link" && (
          <a className="item-meta-link" href={item.url} target="_blank" rel="noreferrer">
            {item.url}
          </a>
        )}
        <div className="tree-actions">
          <button className="icon-btn" title="Move up" aria-label={`Move ${item.title} up`} onClick={async () => { await api.reorderItem(item.id, "up"); onChanged(); }}>↑</button>
          <button className="icon-btn" title="Move down" aria-label={`Move ${item.title} down`} onClick={async () => { await api.reorderItem(item.id, "down"); onChanged(); }}>↓</button>
          <button className="icon-btn danger" title="Delete" aria-label={`Delete ${item.title}`} onClick={remove}>✕</button>
        </div>
      </div>
      {isFile && (
        <div className="publish-controls">
          <button
            className={`visibility-switch ${isPublic ? "is-public" : "is-private"}`}
            type="button"
            role="switch"
            aria-checked={isPublic}
            onClick={toggleVisibility}
            disabled={busy}
          >
            <span className="visibility-switch-track" aria-hidden="true">
              <span className="visibility-switch-thumb" />
            </span>
            {isPublic ? "Public" : "Private"}
          </button>
          <select
            className="schedule-select"
            aria-label={`Schedule ${item.title}`}
            defaultValue=""
            onChange={setSchedule}
            disabled={busy}
          >
            <option value="" disabled>Schedule publish…</option>
            <option value="minute">In 1 minute (test)</option>
            {Array.from({ length: 7 }, (_, index) => index + 1).map((days) => (
              <option key={days} value={days}>
                In {days} {days === 1 ? "day" : "days"}
              </option>
            ))}
            <option value="custom">Custom date & time...</option>
          </select>
          {showCustom && (
            <form className="schedule-custom-form" onSubmit={submitCustomSchedule}>
              <input type="date" value={customDate} onChange={(e) => setCustomDate(e.target.value)} min={new Date().toISOString().slice(0, 10)} required disabled={busy} />
              <input type="time" value={customTime} onChange={(e) => setCustomTime(e.target.value)} required disabled={busy} />
              <button className="btn btn-primary" type="submit" disabled={busy}>Set</button>
              <button className="btn btn-ghost" type="button" onClick={() => { setShowCustom(false); setCustomDate(""); setCustomTime(""); }}>Cancel</button>
            </form>
          )}
          {scheduledAt && (
            <>
              <span className="scheduled-time">
                Scheduled: {scheduledAt.toLocaleString("en-US")}
              </span>
              <button className="schedule-cancel" type="button" onClick={cancelSchedule} disabled={busy}>
                Cancel
              </button>
            </>
          )}
          {busy && <span className="scheduled-time">Saving…</span>}
        </div>
      )}
      {message && <div className="item-row-message" role="status">{message}</div>}
    </div>
  );
}
