/**
 * Shared by Next.js API routes and the Node worker (`npm run worker`).
 * Do not add `server-only` here — it throws when loaded via ts-node in the worker.
 */
import { Queue } from "bullmq";

type JobPayload =
  | { jobId: string }
  | { projectId: string; append?: boolean }
  | { thumbnailJobId: string }
  | { channelScrapeJobId: string }
  | { stepJobId: string };

const redisUrl = process.env.REDIS_URL;

function redisHostForLog(): string {
  if (!redisUrl) return "(none)";
  try {
    return new URL(redisUrl).hostname;
  } catch {
    return "(invalid URL)";
  }
}

/** Retries: 3 attempts with exponential backoff for transient failures (e.g. network, rate limits). */
const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: "exponential" as const,
    delay: 2000,
  },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

export const jobsQueue = redisUrl
  ? new Queue<JobPayload>("jobs", {
      connection: {
        url: redisUrl,
      },
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    })
  : null;

if (process.env.NODE_ENV !== "test") {
  if (!redisUrl) {
    // eslint-disable-next-line no-console
    console.warn(
      "REDIS_URL is not set. Job queue is disabled; job creation will fail until Redis is configured."
    );
  } else if (jobsQueue) {
    // eslint-disable-next-line no-console
    console.log("[queue] Jobs queue connected to Redis:", redisHostForLog());
  }
}

export const JOB_NAME_PROCESS = "processJob";
export const JOB_NAME_PREPARE_FRAMES = "prepareFrames";
export const JOB_NAME_THUMBNAIL_GENERATE = "generateThumbnailJob";
export const JOB_NAME_CHANNEL_SCRAPE = "channelScrape";
/** One step in the post-upload artifact pipeline (ingest → transcript → …). */
export const JOB_NAME_ARTIFACT_STEP = "artifactPipelineStep";
export { redisHostForLog };

