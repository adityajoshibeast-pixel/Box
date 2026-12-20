// Fetches a PDF in byte ranges so the first page can be shown after a few
// MB instead of after the whole file.
//
// pdf.js can do this on its own, but only when it is allowed to read the
// `Accept-Ranges` / `Content-Length` response headers. Our private storage
// does not expose those to the browser, so pdf.js used to fall back to
// downloading the entire file (tens of MB) before painting anything. Here the
// size comes from our own API instead, and the ranges are requested directly.
//
// Storage is a long round trip away and pdf.js discovers what it needs one
// piece at a time, so waiting for it to ask would mean a dozen requests in a
// row. Instead the parts every open needs — the start of the file and its
// end, where the page index lives — are downloaded up front, in parallel, and
// each later request also pulls in the chunks that follow it (a page's data
// is contiguous, and what follows it is usually the next page).

// pdf.js asks for data in multiples of this.
export const PDF_CHUNK_SIZE = 512 * 1024;
const EAGER_HEAD_CHUNKS = 1;
const EAGER_TAIL_CHUNKS = 2;
const READ_AHEAD_CHUNKS = 6;

async function fetchBytes(url, begin, end, signal) {
  const response = await fetch(url, {
    headers: { Range: `bytes=${begin}-${end - 1}` },
    signal,
  });
  // A 200 means the server ignored the range and is sending the whole file.
  if (response.status !== 206) {
    response.body?.cancel?.().catch(() => {});
    throw new Error(`Range request not honoured (${response.status})`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== end - begin) throw new Error("Range length mismatch");
  return bytes;
}

// `refreshUrl` is asked for a new signed URL if the current one has expired.
export function createRangeSource(url, size, { refreshUrl, chunkSize = PDF_CHUNK_SIZE } = {}) {
  const controller = new AbortController();
  const chunkCount = Math.ceil(size / chunkSize);
  const chunks = new Map(); // chunk index -> Promise<Uint8Array>
  const delivered = new Set(); // chunk indexes already handed to pdf.js
  const stats = { requests: 0, bytes: 0 };
  let currentUrl = url;
  let refreshing = null;

  const download = async (index) => {
    const begin = index * chunkSize;
    const end = Math.min(size, begin + chunkSize);
    const usedUrl = currentUrl;
    stats.requests += 1;
    let bytes;
    try {
      bytes = await fetchBytes(usedUrl, begin, end, controller.signal);
    } catch (err) {
      if (controller.signal.aborted || !refreshUrl) throw err;
      if (usedUrl === currentUrl) {
        refreshing ||= refreshUrl().finally(() => {
          refreshing = null;
        });
        currentUrl = await refreshing;
      }
      bytes = await fetchBytes(currentUrl, begin, end, controller.signal);
    }
    stats.bytes += bytes.length;
    return bytes;
  };

  const ensure = (index) => {
    if (index < 0 || index >= chunkCount) return null;
    let promise = chunks.get(index);
    if (!promise) {
      promise = download(index);
      // A failed chunk is retried on the next request for it. The handler
      // also keeps an unused read-ahead failure from being reported.
      promise.catch(() => {
        if (chunks.get(index) === promise) chunks.delete(index);
      });
      chunks.set(index, promise);
    }
    return promise;
  };

  for (let i = 0; i < EAGER_HEAD_CHUNKS; i += 1) ensure(i);
  for (let i = 1; i <= EAGER_TAIL_CHUNKS; i += 1) ensure(chunkCount - i);

  // pdf.js keeps what it is given and never asks twice, so a chunk can be
  // dropped from here as soon as it has been handed over — and must not be
  // downloaded again as read-ahead for a neighbour.
  const take = async (index) => {
    const bytes = await ensure(index);
    chunks.delete(index);
    delivered.add(index);
    return bytes;
  };
  const readAhead = (index) => {
    if (!delivered.has(index)) ensure(index);
  };

  return {
    size,
    chunkSize,
    stats,
    // The first chunk, which pdf.js gets as its starting data.
    head: take(0),
    // `begin` is always on the chunk grid; `end` is too, or is the file end.
    async read(begin, end) {
      const first = Math.floor(begin / chunkSize);
      const last = Math.floor((end - 1) / chunkSize);
      for (let i = 1; i <= READ_AHEAD_CHUNKS; i += 1) readAhead(last + i);
      const wanted = [];
      for (let i = first; i <= last; i += 1) wanted.push(take(i));
      const parts = await Promise.all(wanted);
      if (parts.length === 1) return parts[0];
      const joined = new Uint8Array(end - begin);
      let offset = 0;
      for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
      }
      return joined;
    },
    abort() {
      controller.abort();
    },
  };
}
