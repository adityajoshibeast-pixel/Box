const { S3Client, DeleteObjectCommand, PutObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const { stableViewSigning, VIEW_CACHE_CONTROL } = require("./signing");

const BUCKET = process.env.B2_BUCKET_NAME;

const client = new S3Client({
  region: process.env.B2_REGION || "us-west-004",
  endpoint: process.env.B2_ENDPOINT, // e.g. https://s3.us-west-004.backblazeb2.com
  credentials: {
    accessKeyId: process.env.B2_KEY_ID,
    secretAccessKey: process.env.B2_APPLICATION_KEY,
  },
  // Browser PUTs do not send AWS SDK-generated checksum parameters.
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

function isB2Configured() {
  return Boolean(process.env.B2_ENDPOINT && BUCKET && process.env.B2_KEY_ID && process.env.B2_APPLICATION_KEY);
}

// Returns a short-lived URL the browser can PUT the file to directly.
async function getPresignedUploadUrl(key, contentType) {
  if (!isB2Configured()) {
    throw new Error("Backblaze B2 is not configured (missing B2_* env vars)");
  }
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ...(contentType ? { ContentType: contentType } : {}),
  });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 3600 }); // 1 hour for large file uploads
  return { uploadUrl };
}

// The bucket stays PRIVATE (no payment-history requirement that way), so
// reading a file back also needs a short-lived signed URL, generated fresh
// on each request rather than stored permanently. View responses include
// browser-friendly headers so PDF viewers can render and cache range requests
// without changing the bucket's private access policy.
async function getPresignedDownloadUrl(key, { download, filename, contentType } = {}) {
  const command = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ...(download
      ? { ResponseContentDisposition: `attachment; filename="${filename || key}"` }
      : {
          ResponseContentDisposition: `inline; filename="${filename || key}"`,
          ...(contentType ? { ResponseContentType: contentType } : {}),
          ResponseCacheControl: VIEW_CACHE_CONTROL,
        }),
  });
  return getSignedUrl(
    client,
    command,
    download ? { expiresIn: 3600 } : stableViewSigning()
  );
}

async function deleteB2File(key) {
  if (!key || !BUCKET) return;
  try {
    await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch (err) {
    console.error("B2 delete failed:", err.message);
  }
}

// Size lookup for files that were uploaded before sizes were saved on the
// item. Returns null when the file (or B2 itself) is not reachable.
async function headB2File(key) {
  if (!key || !BUCKET) return null;
  try {
    const out = await client.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return { size: Number(out.ContentLength) || 0 };
  } catch (err) {
    return null;
  }
}

async function uploadB2Buffer(key, buffer, contentType) {
  if (!process.env.B2_ENDPOINT || !BUCKET) {
    throw new Error("Backblaze B2 is not configured (missing B2_* env vars)");
  }
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: buffer,
    ...(contentType ? { ContentType: contentType } : {}),
  });
  await client.send(command);
  return { key };
}

// B2 retains older versions, including files hidden by a delete marker.
// Count their stored bytes too; delete markers themselves contain no data.
async function getB2Usage() {
  if (!isB2Configured()) throw new Error("Backblaze B2 is not configured");
  let usedBytes = 0;
  let objectCount = 0;
  const abortSignal = AbortSignal.timeout(8000);
  let KeyMarker, VersionIdMarker;
  for (;;) {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket: BUCKET, KeyMarker, VersionIdMarker }), { abortSignal });
    for (const version of page.Versions || []) {
      usedBytes += Number(version.Size) || 0;
      objectCount++;
    }
    if (!page.IsTruncated) break;
    if (!page.NextKeyMarker || (page.NextKeyMarker === KeyMarker && page.NextVersionIdMarker === VersionIdMarker)) {
      throw new Error("Backblaze B2 returned incomplete listing pagination");
    }
    KeyMarker = page.NextKeyMarker;
    VersionIdMarker = page.NextVersionIdMarker;
  }
  return { usedBytes, objectCount };
}

module.exports = {
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  deleteB2File,
  headB2File,
  uploadB2Buffer,
  getB2Usage,
  isB2Configured,
};
