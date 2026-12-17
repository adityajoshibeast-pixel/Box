import { api } from "./api.js";

export const STORAGE_OPTIONS = {
  r2: { label: "Cloudflare R2", maxUploadBytes: 5 * 1024 * 1024 * 1024 },
  b2: { label: "Backblaze B2", maxUploadBytes: 5 * 1000 * 1000 * 1000 },
};

export class UploadCancelledError extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadCancelledError";
  }
}

// R2 answers errors with a small XML body: <Error><Code>…</Code><Message>…</Message></Error>
function readStorageError(xhr) {
  try {
    const text = xhr.responseText || "";
    const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1];
    const message = text.match(/<Message>([^<]+)<\/Message>/)?.[1];
    return [code, message].filter(Boolean).join(": ");
  } catch {
    return "";
  }
}

// Uploads a file straight from the browser to the selected storage with a presigned
// PUT URL, so it never passes through the serverless function (which caps
// request bodies at ~4.5 MB). Resolves with { key }.
//
//   onProgress({ percent, loaded, total })  — called as bytes go out
//   signal                                  — AbortSignal; aborting cancels the upload
//
// Any failure rejects with a readable Error. There is no silent fallback to
// another storage provider.
export async function uploadToStorage(file, { storage, onProgress, signal } = {}) {
  const provider = STORAGE_OPTIONS[storage];
  if (!provider) throw new Error("Select a storage provider.");
  if (!file) throw new Error("Choose a file.");
  if (file.size === 0) throw new Error("This file is empty (0 bytes).");
  if (file.size > provider.maxUploadBytes) {
    throw new Error(`${provider.label} supports a maximum of 5 ${storage === "r2" ? "GiB" : "GB"} per upload.`);
  }
  if (signal?.aborted) throw new UploadCancelledError();

  const contentType = file.type || "application/octet-stream";

  let presigned;
  try {
    presigned = await api.getStorageUploadUrl(storage, file.name, contentType);
  } catch (err) {
    throw new Error(`Could not start the upload: ${err.message}`);
  }
  if (signal?.aborted) throw new UploadCancelledError();

  const { uploadUrl, key } = presigned;
  if (presigned.storage !== storage) throw new Error("The upload destination did not match your selection.");

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let sentAnything = false;
    // On very large (1 GB+) uploads, Chrome's xhr.upload.onprogress has been
    // seen to report a `loaded` value lower than an earlier event for the
    // SAME in-flight request (no new request is sent — confirmed in devtools:
    // one presign + one PUT, no retry). So the bar never goes backwards; it
    // only ever reports the highest byte count seen so far for this upload.
    let maxLoaded = 0;

    const onAbortSignal = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", onAbortSignal);
    signal?.addEventListener("abort", onAbortSignal);

    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", contentType);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      maxLoaded = Math.max(maxLoaded, event.loaded);
      sentAnything = sentAnything || maxLoaded > 0;
      onProgress?.({
        percent: Math.min(100, Math.round((maxLoaded / event.total) * 100)),
        loaded: maxLoaded,
        total: event.total,
      });
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ percent: 100, loaded: file.size, total: file.size });
        resolve({ key, storage });
        return;
      }
      const detail = readStorageError(xhr);
      const hint =
        xhr.status === 403
          ? ` The upload link has expired or the ${provider.label} credentials are incorrect.`
          : "";
      reject(
        new Error(`${provider.label} upload failed (HTTP ${xhr.status}${detail ? ` - ${detail}` : ""}).${hint}`)
      );
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new Error(
          sentAnything
            ? `The ${provider.label} upload stopped (network error). Check your internet connection and try again.`
            : `The ${provider.label} upload did not start (network/CORS error). Check that this site's origin and the PUT method are allowed by the selected bucket CORS policy.`
        )
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new UploadCancelledError());
    };

    xhr.send(file);
  });
}
