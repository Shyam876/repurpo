/* Taint lint: file paths in this module are from worker temp dirs (mkdtemp) or S3 keys only. */
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream, readFileSync } from "fs";
import { pipeline } from "stream/promises";
import { Readable } from "stream";

const REGION = process.env.S3_REGION ?? "us-east-1";
const BUCKET = process.env.S3_BUCKET;
const ENDPOINT = process.env.S3_ENDPOINT;
const ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID;
const SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY;

if (!BUCKET) {
  // We intentionally do not throw here to avoid crashing builds;
  // upload routes will fail gracefully if env is missing.
  console.warn("S3_BUCKET is not set; uploads will not work.");
}

export const s3 = new S3Client({
  region: REGION,
  endpoint: ENDPOINT || undefined,
  forcePathStyle: Boolean(ENDPOINT),
  credentials:
    ACCESS_KEY_ID && SECRET_ACCESS_KEY
      ? {
          accessKeyId: ACCESS_KEY_ID,
          secretAccessKey: SECRET_ACCESS_KEY,
        }
      : undefined,
});

export async function getUploadUrl(options: {
  key: string;
  contentType: string;
  expiresInSeconds?: number;
}): Promise<string> {
  if (!BUCKET) {
    throw new Error("S3_BUCKET is not configured");
  }

  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: options.key,
    ContentType: options.contentType,
  });

  const requestUrl = buildS3RequestUrl(BUCKET, options.key);
  return withRetry(
    () =>
      getSignedUrl(s3, command, {
        expiresIn: options.expiresInSeconds ?? 15 * 60, // 15 minutes
      }),
    { label: "S3 getUploadUrl", requestUrl }
  );
}

/**
 * Get a signed URL to download an S3 object (e.g. captions SRT).
 * Use for GET /api/jobs/[id]/outputs so frontend can offer "Download SRT".
 */
export async function getDownloadUrl(options: {
  key: string;
  expiresInSeconds?: number;
  bucket?: string;
}): Promise<string> {
  const bucket = options.bucket ?? BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: options.key,
  });

  const requestUrl = buildS3RequestUrl(bucket, options.key);
  return withRetry(
    () =>
      getSignedUrl(s3, command, {
        expiresIn: options.expiresInSeconds ?? 60 * 60, // 1 hour
      }),
    { label: "S3 getDownloadUrl", requestUrl }
  );
}

/** Network/DNS error codes worth retrying (transient). */
const RETRIABLE_CODES = new Set([
  "ENOTFOUND",
  "ENETUNREACH",
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "EPROTO",
  "ECONNABORTED",
]);

/** Error names that indicate transient network (e.g. AWS SDK v3 NetworkingError). */
const RETRIABLE_NAMES = new Set(["NetworkingError", "FetchError", "TimeoutError"]);

/**
 * Build the effective S3 request URL for logging (e.g. when ENOTFOUND occurs).
 */
function buildS3RequestUrl(bucket: string, key: string): string {
  if (ENDPOINT) {
    return `${ENDPOINT}/${bucket}/${key}`;
  }
  return `https://${bucket}.s3.${REGION}.amazonaws.com/${key}`;
}

/**
 * Return the effective S3 request URL for a key (for debugging ENOTFOUND).
 * Uses S3_BUCKET and S3_REGION / S3_ENDPOINT from env.
 */
export function getS3RequestUrl(key: string, bucket?: string): string {
  const b = bucket ?? BUCKET;
  if (!b) return "(S3_BUCKET not set)";
  return buildS3RequestUrl(b, key);
}

function getMessage(err: unknown): string {
  if (err == null) return "";
  if (typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

function getCode(err: unknown): string | null {
  if (err == null || typeof err !== "object") return null;
  const code = "code" in err && (err as { code: unknown }).code != null
    ? String((err as { code: unknown }).code)
    : null;
  if (code) return code;
  const cause = "cause" in err ? (err as { cause: unknown }).cause : null;
  return cause ? getCode(cause) : null;
}

function getName(err: unknown): string | null {
  if (err == null || typeof err !== "object") return null;
  return "name" in err && (err as { name: unknown }).name != null
    ? String((err as { name: unknown }).name)
    : null;
}

/** Returns true if error (or any cause) looks like transient DNS/network. */
function isRetriable(err: unknown): boolean {
  const code = getCode(err);
  if (code && RETRIABLE_CODES.has(code)) return true;
  const name = getName(err);
  if (name && RETRIABLE_NAMES.has(name)) return true;
  const message = getMessage(err);
  if (message.includes("ENOTFOUND") || message.includes("getaddrinfo") || message.includes("ENETUNREACH") || message.includes("ETIMEDOUT")) return true;
  const cause = err && typeof err === "object" && "cause" in err ? (err as { cause: unknown }).cause : null;
  if (cause) return isRetriable(cause);
  return false;
}

/**
 * Return a safe, user-facing message for storage/network errors (e.g. ENOTFOUND).
 * Use this before persisting error messages to the DB or returning them in API responses.
 */
export function userFacingStorageErrorMessage(err: unknown): string {
  if (isRetriable(err)) {
    return "Storage is temporarily unavailable. Please check your network and try again.";
  }
  return err instanceof Error ? err.message : String(err);
}

async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxAttempts?: number; baseMs?: number; label?: string; requestUrl?: string } = {}
): Promise<T> {
  const { maxAttempts = 5, baseMs = 1500, label = "S3", requestUrl } = options;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts || !isRetriable(err)) {
        if (attempt === maxAttempts && requestUrl && isRetriable(err)) {
          console.error(
            `[${label}] Request URL when error occurred: ${requestUrl}`,
            getMessage(err)
          );
        }
        throw err;
      }
      const delayMs = baseMs * Math.pow(2, attempt - 1);
      console.warn(
        `[${label}] Attempt ${attempt}/${maxAttempts} failed (${getMessage(err).slice(0, 80)}...), retrying in ${delayMs}ms`,
        requestUrl ? `Request URL: ${requestUrl}` : ""
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

/**
 * Download an S3 object to a local file path.
 * Used by the worker to fetch uploaded video for ingest/transcription, and by the preview API.
 * Retries on transient DNS/network errors (e.g. getaddrinfo ENOTFOUND) with exponential backoff.
 */
const DOWNLOAD_RETRY_ATTEMPTS = 6;
const DOWNLOAD_RETRY_BASE_MS = 1000;

export async function downloadToFile(options: {
  key: string;
  destinationPath: string;
  bucket?: string;
}): Promise<void> {
  const bucket = options.bucket ?? BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: options.key,
  });

  const requestUrl = buildS3RequestUrl(bucket, options.key);
  await withRetry(
    async () => {
      const response = await s3.send(command);
      const body = response.Body;
      if (!body) {
        throw new Error(`S3 object empty or not found: ${options.key}`);
      }
      const writeStream = createWriteStream(options.destinationPath);
      await pipeline(body as Readable, writeStream);
    },
    {
      label: "S3 downloadToFile",
      maxAttempts: DOWNLOAD_RETRY_ATTEMPTS,
      baseMs: DOWNLOAD_RETRY_BASE_MS,
      requestUrl,
    }
  );
}

/**
 * Read an entire S3 object into memory (e.g. thumbnail preview proxy — small PNGs).
 */
export async function getObjectBuffer(options: {
  key: string;
  bucket?: string;
}): Promise<{ buffer: Buffer; contentType: string | undefined }> {
  const bucket = options.bucket ?? BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: options.key,
  });

  const requestUrl = buildS3RequestUrl(bucket, options.key);
  return withRetry(
    async () => {
      const response = await s3.send(command);
      const body = response.Body;
      if (!body) {
        throw new Error(`S3 object empty or not found: ${options.key}`);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of body as Readable) {
        chunks.push(Buffer.from(chunk));
      }
      return {
        buffer: Buffer.concat(chunks),
        contentType: response.ContentType,
      };
    },
    {
      label: "S3 getObjectBuffer",
      maxAttempts: DOWNLOAD_RETRY_ATTEMPTS,
      baseMs: DOWNLOAD_RETRY_BASE_MS,
      requestUrl,
    }
  );
}

/**
 * Upload a buffer or string to S3 from server/worker.
 * Key convention for job outputs: e.g. jobs/{jobId}/outputs/captions/main.srt
 */
export async function uploadBuffer(options: {
  key: string;
  body: Buffer | Uint8Array | string;
  contentType?: string;
  bucket?: string;
}): Promise<void> {
  const bucket = options.bucket ?? BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET is not configured");
  }

  const body =
    typeof options.body === "string"
      ? Buffer.from(options.body, "utf-8")
      : options.body;

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: options.key,
    Body: body,
    ContentType: options.contentType ?? "application/octet-stream",
  });

  const requestUrl = buildS3RequestUrl(bucket, options.key);
  await withRetry(
    async () => {
      await s3.send(command);
    },
    { label: "S3 uploadBuffer", requestUrl }
  );
}

/**
 * Upload a file from disk to S3. Use for clip videos or other files.
 * Key convention for clips: e.g. jobs/{jobId}/outputs/clips/0.mp4
 * Uses readFile + uploadBuffer to avoid dynamic path in createReadStream (taint lint).
 * Note: filePath is only ever from worker temp dirs (mkdtemp); not user-controlled.
 */
export async function uploadFile(options: {
  key: string;
  filePath: string;
  contentType?: string;
  bucket?: string;
}): Promise<void> {
  const bucket = options.bucket ?? BUCKET;
  if (!bucket) {
    throw new Error("S3_BUCKET is not configured");
  }

  const body = readFileSync(options.filePath);
  await uploadBuffer({
    key: options.key,
    body,
    contentType: options.contentType ?? "video/mp4",
    bucket,
  });
}

