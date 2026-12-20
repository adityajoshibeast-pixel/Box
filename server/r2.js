// Cloudflare R2 storage (S3-compatible). The bucket stays PRIVATE: browsers
// upload with a short-lived presigned PUT URL and read with a short-lived
// presigned GET URL, so no file ever passes through the serverless function
// (Vercel caps request bodies at ~4.5 MB).
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const URL_EXPIRY_SECONDS = 3600; // 1 hour
const { stableViewSigning, VIEW_CACHE_CONTROL } = require("./signing");

let cachedClient = null;

function isR2Configured() {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME
  );
}

function getBucket() {
  return process.env.R2_BUCKET_NAME;
}

// Created lazily so a missing env var gives a clear error on the request that
// needs R2 instead of crashing the whole API at import time.
function getClient() {
  if (!isR2Configured()) {
    throw new Error(
      "Cloudflare R2 is not configured (missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY or R2_BUCKET_NAME)"
    );
  }
  if (!cachedClient) {
    cachedClient = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
      // Always sign https://<account>.r2.cloudflarestorage.com/<bucket>/<key>
      // so the URL host never depends on the bucket name.
      forcePathStyle: true,
      // Newer AWS SDK versions add CRC32 checksum parameters to presigned
      // URLs by default. A browser PUT cannot supply them and R2 rejects the
      // upload, so only add checksums when an operation requires one.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return cachedClient;
}

// Content-Disposition that is safe for any filename (Hindi, spaces, quotes):
// an ASCII fallback plus the RFC 5987 UTF-8 form.
function contentDisposition(filename, inline) {
  const name = String(filename || "file").replace(/[\r\n]/g, " ").trim() || "file";
  const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// Short-lived URL the browser PUTs the file to directly.
async function getPresignedUploadUrl(key, contentType) {
  const command = new PutObjectCommand({
    Bucket: getBucket(),
    Key: key,
    ...(contentType ? { ContentType: contentType } : {}),
  });
  const uploadUrl = await getSignedUrl(getClient(), command, {
    expiresIn: URL_EXPIRY_SECONDS,
  });
  return { uploadUrl };
}

// Short-lived URL for viewing (inline) or downloading (attachment).
async function getPresignedDownloadUrl(key, { filename, inline = false, contentType } = {}) {
  const command = new GetObjectCommand({
    Bucket: getBucket(),
    Key: key,
    ResponseContentDisposition: contentDisposition(filename || key, inline),
    ...(inline && contentType ? { ResponseContentType: contentType } : {}),
    ...(inline ? { ResponseCacheControl: VIEW_CACHE_CONTROL } : {}),
  });
  return getSignedUrl(
    getClient(),
    command,
    inline ? stableViewSigning() : { expiresIn: URL_EXPIRY_SECONDS }
  );
}

// Returns { size, contentType } or null when the object does not exist.
async function headR2File(key) {
  try {
    const out = await getClient().send(
      new HeadObjectCommand({ Bucket: getBucket(), Key: key })
    );
    return { size: Number(out.ContentLength) || 0, contentType: out.ContentType };
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || err?.name === "NotFound" || err?.name === "NoSuchKey") return null;
    throw err;
  }
}

async function deleteR2File(key) {
  if (!key || !isR2Configured()) return;
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: getBucket(), Key: key }));
  } catch (err) {
    console.error("R2 delete failed:", err.message);
  }
}

// Include all completed objects in the bucket, not just items in MongoDB.
async function getR2Usage() {
  let usedBytes = 0;
  let objectCount = 0;
  const abortSignal = AbortSignal.timeout(8000);
  let ContinuationToken;
  for (;;) {
    const page = await getClient().send(new ListObjectsV2Command({ Bucket: getBucket(), ContinuationToken }), { abortSignal });
    for (const object of page.Contents || []) {
      usedBytes += Number(object.Size) || 0;
      objectCount++;
    }
    if (!page.IsTruncated) break;
    if (!page.NextContinuationToken || page.NextContinuationToken === ContinuationToken) {
      throw new Error("Cloudflare R2 returned incomplete listing pagination");
    }
    ContinuationToken = page.NextContinuationToken;
  }
  return { usedBytes, objectCount };
}

module.exports = {
  isR2Configured,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  headR2File,
  deleteR2File,
  getR2Usage,
  contentDisposition,
};
