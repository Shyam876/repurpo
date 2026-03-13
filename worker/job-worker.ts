/**
 * BullMQ worker: processes jobs from the "jobs" queue.
 * Run with: npm run worker (requires REDIS_URL and DATABASE_URL in .env).
 */
import "dotenv/config";
import { Worker } from "bullmq";
import { prisma } from "../lib/db";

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
      data: { status: "analyzing", startedAt: new Date() },
    });

    // Stub: simulate work (remove or replace with real pipeline later)
    await new Promise((r) => setTimeout(r, 2000));

    await prisma.job.update({
      where: { id: jobId },
      data: { status: "completed", completedAt: new Date() },
    });
  },
  {
    connection: { url: redisUrl },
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
