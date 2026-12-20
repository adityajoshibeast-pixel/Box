// Signing options for "view in the page" URLs.
//
// A presigned URL normally embeds the exact second it was made, so every
// visit gets a different URL and the browser can never reuse what it already
// downloaded. Rounding the signing time down to a 30-minute mark makes every
// view URL issued in that window identical, which lets the browser cache
// serve a reopened PDF, image or video instead of fetching it again.
const WINDOW_MS = 30 * 60 * 1000;
// Valid for 90 minutes from the window start, i.e. 60-90 minutes from now.
const EXPIRY_SECONDS = 90 * 60;

function stableViewSigning(now = Date.now()) {
  return {
    signingDate: new Date(Math.floor(now / WINDOW_MS) * WINDOW_MS),
    expiresIn: EXPIRY_SECONDS,
  };
}

// Private: the URL is per-visitor-session material, not for shared caches.
const VIEW_CACHE_CONTROL = "private, max-age=3600";

module.exports = { stableViewSigning, VIEW_CACHE_CONTROL };
