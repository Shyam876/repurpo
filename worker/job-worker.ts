/**
 * BullMQ worker: processes jobs from the "jobs" queue.
 * Run with: npm run worker (requires REDIS_URL, DATABASE_URL, S3_* in .env).
 * Requires ffprobe (FFmpeg) on PATH for ingest.
 */
import "dotenv/config";
import { Worker } from "bullmq";
import { prisma } from "../lib/db";
import { runIngestStage } from "./stages/ingest";
import { runTranscriptionStage } from "./stages/transcription";
import { runAnalysisStage } from "./stages/analysis";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  console.error("REDIS_URL is not set. Add it to .env and try again.");
  process.exit(1);
}

const QUEUE_NAME = "jobs";

const worker = new Worker<{ jobId: string }>(
  QUEUE_NAME,
  async (job) => {
    const { jobId } = job.data;
    if (!jobId) {
      throw new Error("Job data missing jobId");
    }

    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: "analyzing",
        startedAt: new Date(),
        errorMessage: null,
      },
    });

    try {
      await runIngestStage(jobId);
      console.log(`[${jobId}] Ingest done`);

      await runTranscriptionStage(jobId);
      console.log(`[${jobId}] Transcript saved to JobOutput`);

      await runAnalysisStage(jobId);
      console.log(`[${jobId}] Chapters & moments saved to JobOutput`);

      await prisma.job.update({
        where: { id: jobId },
        data: {
          status: "completed",
          completedAt: new Date(),
        },
      });
      console.log(`[${jobId}] Job completed`);
    } catch (err) {
      const message =
        (err instanceof Error ? err.message : String(err)) || "Unknown error";
      await prisma.job.update({
        where: { id: jobId },
        data: {
          status: "failed",
          errorMessage: message.slice(0, 1000),
        },
      });
      throw err;
    }
  },
  {
    connection: { url: redisUrl },
    concurrency: 1,
  }
);

worker.on("completed", (job) => {
  console.log(`Job ${job.id} (jobId: ${job.data.jobId}) completed`);
});

worker.on("failed", (job, err) => {
  console.error(`Job ${job?.id} failed:`, err?.message);
  if (job?.data?.jobId) {
    prisma.job
      .update({
        where: { id: job.data.jobId },
        data: {
          status: "failed",
          errorMessage: err?.message ?? "Worker error",
        },
      })
      .catch((e) => console.error("Failed to update job status:", e));
  }
});

function shutdown() {
  worker
    .close()
    .then(() => {
      console.log("Worker closed");
      process.exit(0);
    })
    .catch((e) => {
      console.error("Error closing worker:", e);
      process.exit(1);
    });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

console.log(`Worker listening on queue "${QUEUE_NAME}"`);
