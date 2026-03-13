import { Queue } from "bullmq";

type JobPayload = {
  jobId: string;
};

const redisUrl = process.env.REDIS_URL;

export const jobsQueue = redisUrl
  ? new Queue<JobPayload>("jobs", {
      connection: {
        url: redisUrl,
      },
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

