/**
 * BullMQ worker: processes jobs from the "jobs" queue.
 * Run with: npm run worker (requires REDIS_URL, DATABASE_URL, S3_* in .env).
 * Requires ffprobe (FFmpeg) on PATH for ingest.
 * Copy stage requires ANTHROPIC_API_KEY or OPENAI_API_KEY per ANALYSIS_PROVIDER.
 */
import "dotenv/config";

// Log immediately so the user sees output when they run: npm run worker
console.log("[repurpo worker] Starting...");

import { Worker } from "bullmq";
import { prisma } from "../lib/db";
import { runIngestStage } from "./stages/ingest";
import { runTranscriptionStage } from "./stages/transcription";
import { runAnalysisStage } from "./stages/analysis";
import { runCopyStage } from "./stages/copy";
import { runCaptionsStage } from "./stages/captions";
import { runClipsStage } from "./stages/clips";
import { runThumbnailsStage } from "./stages/thumbnails";
import { runPostersStage } from "./stages/posters";
import { OUTPUT_TYPE_TRANSCRIPT, PLATFORM_JOB_LEVEL } from "../lib/job-output-types";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  console.error("REDIS_URL is not set. Add it to .env and try again.");
  process.exit(1);
}

/** Ensure we never mark a job completed if the pipeline didn't produce at least a transcript. */
async function hasTranscript(jobId: string): Promise<boolean> {
  const out = await prisma.jobOutput.findUnique({
    where: {
      jobId_outputType_platform: {
        jobId,
        outputType: OUTPUT_TYPE_TRANSCRIPT,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
  });
  return out != null && (out.payload as { segments?: unknown[] } | null)?.segments?.length != null;
}

const QUEUE_NAME = "jobs";

const worker = new Worker<{ jobId: string }>(
  QUEUE_NAME,
  async (job) => {
    const { jobId } = job.data;
    console.log(`[${jobId}] Job received, starting pipeline...`);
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
        data: { status: "generating" },
      });

      await runCopyStage(jobId);
      console.log(`[${jobId}] Copy saved to JobOutput (if requested)`);

      await runCaptionsStage(jobId);
      console.log(`[${jobId}] Captions saved to JobOutput (if requested)`);

      await runClipsStage(jobId);
      console.log(`[${jobId}] Clips saved to JobOutput (if requested)`);

      await runThumbnailsStage(jobId);
      console.log(`[${jobId}] Thumbnails saved to JobOutput (if requested)`);

      await runPostersStage(jobId);
      console.log(`[${jobId}] Posters saved to JobOutput (if requested)`);

      const hasOutput = await hasTranscript(jobId);
      if (!hasOutput) {
        throw new Error(
          "Pipeline finished but no transcript was produced. Ensure the source video has an audio track and the worker has access to S3 and the transcription API."
        );
      }

      const jobRecord = await prisma.job.update({
        where: { id: jobId },
        data: {
          status: "completed",
          completedAt: new Date(),
        },
        select: { projectId: true },
      });
      await prisma.project.update({
        where: { id: jobRecord.projectId },
        data: { status: "ready" },
      });
      console.log(`[${jobId}] Job completed`);
    } catch (err) {
      const message =
        (err instanceof Error ? err.message : String(err)) || "Unknown error";
      const jobRecord = await prisma.job.update({
        where: { id: jobId },
        data: {
          status: "failed",
          errorMessage: message.slice(0, 1000),
        },
        select: { projectId: true },
      });
      await prisma.project.update({
        where: { id: jobRecord.projectId },
        data: { status: "ready" },
      });
      throw err;
    }
  },
  {
    connection: {
      url: redisUrl,
      maxRetriesPerRequest: null,
    },
    concurrency: 1,
  }
);

worker.on("ready", () => {
  console.log("[repurpo worker] Redis connection ready. Waiting for jobs (queue: \"jobs\").");
});

worker.on("error", (err) => {
  console.error("[repurpo worker] Redis/worker error:", err.message);
});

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

let redisHost = "unknown";
try {
  redisHost = new URL(redisUrl).hostname;
} catch {
  // ignore
}
console.log(`[repurpo worker] Queue: "${QUEUE_NAME}", Redis: ${redisHost}. Ensure the app uses the same REDIS_URL so jobs reach this worker.`);
