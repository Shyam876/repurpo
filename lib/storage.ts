import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { createWriteStream } from "fs";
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

  return withRetry(
    () =>
      getSignedUrl(s3, command, {
        expiresIn: options.expiresInSeconds ?? 15 * 60, // 15 minutes
      }),
    { label: "S3 getUploadUrl" }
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
]);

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

/** Returns true if error (or any cause) looks like transient DNS/network. */
function isRetriable(err: unknown): boolean {
  const code = getCode(err);
  if (code && RETRIABLE_CODES.has(code)) return true;
  const message = getMessage(err);
  if (message.includes("ENOTFOUND") || message.includes("getaddrinfo")) return true;
  const cause = err && typeof err === "object" && "cause" in err ? (err as { cause: unknown }).cause : null;
  if (cause) return isRetriable(cause);
  return false;
}

async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxAttempts?: number; baseMs?: number; label?: string } = {}
): Promise<T> {
  const { maxAttempts = 5, baseMs = 1500, label = "S3" } = options;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts || !isRetriable(err)) throw err;
      const delayMs = baseMs * Math.pow(2, attempt - 1);
      console.warn(
        `[${label}] Attempt ${attempt}/${maxAttempts} failed (${getMessage(err).slice(0, 80)}...), retrying in ${delayMs}ms`
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

/**
 * Download an S3 object to a local file path.
 * Used by the worker to fetch uploaded video for ingest/transcription.
 * Retries on transient DNS/network errors (e.g. getaddrinfo ENOTFOUND) with exponential backoff.
 */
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
    { label: "S3 downloadToFile" }
  );
}

