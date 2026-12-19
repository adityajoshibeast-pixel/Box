// Shared helpers for showing files: labels, sizes, URLs and type icons.

export const FILE_TYPES = ["pdf", "img", "mp4", "video"];

export const TYPE_LABEL = {
  link: "Link",
  pdf: "PDF",
  img: "Image",
  mp4: "Video",
  video: "Video",
};

// 1536 -> "1.5 KB", 1288490188 -> "1.2 GB". Returns "" when the size is unknown.
export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let index = 0;
  let amount = value;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  const digits = index === 0 ? 0 : amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits)} ${units[index]}`;
}

export function formatUploadDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

// Where an item's file is kept. New uploads carry `storage: "r2"` or `"b2"`; items made
// before the move to Cloudflare R2 only have `provider`.
export function getStorage(item) {
  return item?.storage || item?.provider || (item?.file_url ? "blob" : "");
}

// R2 and B2 buckets are private, so their files are opened through the API,
// which redirects to a freshly signed URL. Older Cloudinary / Vercel Blob
// files keep using the public URL saved on the item.
export function getItemUrls(item) {
  const storage = getStorage(item);
  if (storage === "r2" || storage === "b2" || !item.file_url) {
    return {
      viewUrl: `/api/items/${item.id}/open`,
      downloadUrl: `/api/items/${item.id}/open?download=1`,
    };
  }
  return {
    viewUrl: item.file_url,
    downloadUrl: item.download_url || item.file_url,
  };
}

export function getLinkHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const ICON_PATHS = {
  pdf: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </>
  ),
  img: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="8.5" cy="10" r="1.6" />
      <path d="m4 17 4.5-4.5 3.5 3.5 3-3 5 5" />
    </>
  ),
  video: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m10 9.2 5 2.8-5 2.8z" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a4.5 4.5 0 0 0 6.4.4l2.7-2.7a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2" />
      <path d="M14 11a4.5 4.5 0 0 0-6.4-.4l-2.7 2.7a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" />
    </>
  ),
  folder: (
    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.7a2 2 0 0 1 1.5.7l1 1.1a2 2 0 0 0 1.5.7h5.3A2.5 2.5 0 0 1 21 10v6.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" />
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <path d="m7.5 11 4.5 4.5 4.5-4.5" />
      <path d="M5 19.5h14" />
    </>
  ),
  external: (
    <>
      <path d="M14 5h5v5" />
      <path d="M19 5 11 13" />
      <path d="M18 14v3.5A1.5 1.5 0 0 1 16.5 19h-10A1.5 1.5 0 0 1 5 17.5v-10A1.5 1.5 0 0 1 6.5 6H10" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V5" />
      <path d="m7.5 9 4.5-4.5L16.5 9" />
      <path d="M5 19.5h14" />
    </>
  ),
  empty: (
    <>
      <path d="M4 13.5 6.2 6.7A2 2 0 0 1 8.1 5.3h7.8a2 2 0 0 1 1.9 1.4L20 13.5" />
      <path d="M4 13.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.5h-4.5a3.5 3.5 0 0 1-7 0z" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5v.1" />
    </>
  ),
};

// Decorative line icon. Always hidden from screen readers: the text next to
// it (title, type label) already says what the thing is.
export function Icon({ name, size = 22, className = "" }) {
  const key = name === "mp4" ? "video" : name;
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[key] || ICON_PATHS.pdf}
    </svg>
  );
}
