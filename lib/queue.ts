import { Queue } from "bullmq";

type JobPayload = {
  jobId: string;
};

const redisUrl = process.env.REDIS_URL;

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

if (!redisUrl && process.env.NODE_ENV !== "test") {
  // Keep the app usable even if Redis is not configured,
  // but surface a clear warning in server logs.
  // Job creation will fail fast with a helpful error when the queue is missing.
  // eslint-disable-next-line no-console
  console.warn(
    "REDIS_URL is not set. Job queue is disabled; job creation will fail until Redis is configured."
  );
}

export const JOB_NAME_PROCESS = "processJob";

