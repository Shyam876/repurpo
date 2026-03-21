/**
 * BullMQ worker: processes jobs from the "jobs" queue.
 * Run with: npm run worker (requires REDIS_URL, DATABASE_URL, S3_* in .env).
 * Requires ffprobe (FFmpeg) on PATH for ingest.
 * Copy stage requires ANTHROPIC_API_KEY or OPENAI_API_KEY per ANALYSIS_PROVIDER.
 *
 * Loads .env from project root so the worker gets the same env even when started
 * with a different cwd (e.g. process managers or deploy scripts).
 */
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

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
import { runResolveThumbnailFramesStage } from "./stages/resolve-thumbnail-frames";
import { runThumbnailsStage } from "./stages/thumbnails";
import { runPostersStage } from "./stages/posters";
import { runPrepareFramesStage } from "./stages/prepare-frames";
import { OUTPUT_TYPE_TRANSCRIPT, PLATFORM_JOB_LEVEL } from "../lib/job-output-types";
import {
  JOB_NAME_ARTIFACT_STEP,
  JOB_NAME_CHANNEL_SCRAPE,
  JOB_NAME_PREPARE_FRAMES,
  JOB_NAME_THUMBNAIL_GENERATE,
  jobsQueue,
} from "../lib/queue";
import { userFacingStorageErrorMessage } from "../lib/storage";
import { runThumbnailGenerationJobStage } from "./stages/thumbnail-generation-job";
import { runChannelScrapeJobStage } from "./stages/channel-scrape";
import { runArtifactPipelineStep } from "./stages/artifact-pipeline-step";
import { cloneArtifactTierABToProcessJob } from "../lib/artifact-pipeline/clone-tier-ab";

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

async function maybeAutoEnqueueTrackBThumbnailJob(jobId: string): Promise<void> {
  const jobRecord = await prisma.job.findUnique({
    where: { id: jobId },
    select: { projectId: true, project: { select: { userId: true, sourceStorageKey: true } }, config: true },
  });
  if (!jobRecord?.projectId || !jobRecord.project?.userId || !jobRecord.project.sourceStorageKey) return;
  const config = (jobRecord.config ?? {}) as { outputTypes?: string[] };
  const requested = Array.isArray(config.outputTypes) ? config.outputTypes : [];
  const wantsThumbnailTrack = requested.includes("thumbnails") || requested.includes("posters");
  if (!wantsThumbnailTrack) return;
  if (!jobsQueue) return;

  const existingActive = await prisma.thumbnailGenerationJob.findFirst({
    where: {
      projectId: jobRecord.projectId,
      status: { in: ["queued", "extracting_frames", "scoring", "generating_brief", "composing"] },
    },
    select: { id: true },
  });
  if (existingActive) return;

  const created = await prisma.thumbnailGenerationJob.create({
    data: {
      userId: jobRecord.project.userId,
      projectId: jobRecord.projectId,
      status: "queued",
      progress: 0,
      error: null,
    },
  });
  await jobsQueue.add(JOB_NAME_THUMBNAIL_GENERATE, { thumbnailJobId: created.id }, { jobId: created.id });
  console.log(`[${jobId}] Auto-enqueued Track B thumbnail job ${created.id}`);
}

const QUEUE_NAME = "jobs";

const worker = new Worker<{
  jobId?: string;
  projectId?: string;
  append?: boolean;
  thumbnailJobId?: string;
  channelScrapeJobId?: string;
  stepJobId?: string;
}>( 
  QUEUE_NAME,
  async (job) => {
    if (job.name === JOB_NAME_PREPARE_FRAMES) {
      const projectId = job.data.projectId;
      if (!projectId) throw new Error("PrepareFrames job missing projectId");
      const append = Boolean(job.data.append);
      const maxAttempts = 5;
      let lastErr: Error | null = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          console.log(`[prepareFrames] Project ${projectId} — attempt ${attempt}/${maxAttempts}${append ? " (append)" : ""}`);
          await runPrepareFramesStage(projectId, { append });
          console.log(`[prepareFrames] Project ${projectId} — done`);
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          console.warn(`[prepareFrames] Project ${projectId} attempt ${attempt} failed:`, lastErr.message);
          if (attempt === maxAttempts) {
            console.error(`[prepareFrames] Project ${projectId} failed after ${maxAttempts} attempts:`, lastErr);
            const message = userFacingStorageErrorMessage(lastErr).slice(0, 500);
            await prisma.project.update({
              where: { id: projectId },
              data: {
                candidateFramesStatus: "failed",
                candidateFramesError: message,
                candidateFramesProgress: null,
                candidateFramesStep: null,
              },
            });
            throw lastErr;
          }
        }
      }
      return;
    }

    if (job.name === JOB_NAME_THUMBNAIL_GENERATE) {
      const thumbnailJobId = job.data.thumbnailJobId;
      if (!thumbnailJobId) throw new Error("Thumbnail generation job missing thumbnailJobId");
      console.log(`[${thumbnailJobId}] Thumbnail generation job received`);
      await runThumbnailGenerationJobStage(thumbnailJobId);
      return;
    }

    if (job.name === JOB_NAME_CHANNEL_SCRAPE) {
      const channelScrapeJobId = job.data.channelScrapeJobId;
      if (!channelScrapeJobId) throw new Error("Channel scrape job missing channelScrapeJobId");
      console.log(`[${channelScrapeJobId}] Channel scrape job received`);
      await runChannelScrapeJobStage(channelScrapeJobId);
      return;
    }

    if (job.name === JOB_NAME_ARTIFACT_STEP) {
      const stepJobId = job.data.stepJobId;
      if (!stepJobId) throw new Error("Artifact pipeline step missing stepJobId");
      console.log(`[artifact] Step job ${stepJobId} received`);
      await runArtifactPipelineStep(stepJobId);
      return;
    }

    const jobId = job.data.jobId;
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

      const jobRow = await prisma.job.findUnique({
        where: { id: jobId },
        select: { projectId: true },
      });
      const clonedTierAB =
        jobRow != null ? await cloneArtifactTierABToProcessJob(jobRow.projectId, jobId) : false;
      if (clonedTierAB) {
        console.log(`[${jobId}] Tier A+B cloned from completed artifact pipeline (skipping ASR/analysis/copy/captions)`);
      }

      if (!clonedTierAB) {
        await runTranscriptionStage(jobId);
        console.log(`[${jobId}] Transcript saved to JobOutput`);

        await runAnalysisStage(jobId);
        console.log(`[${jobId}] Chapters & moments saved to JobOutput`);
      }
      await maybeAutoEnqueueTrackBThumbnailJob(jobId);
      console.log(`[${jobId}] Track B trigger check complete`);

      await prisma.job.update({
        where: { id: jobId },
        data: { status: "generating" },
      });

      if (!clonedTierAB) {
        await runCopyStage(jobId);
        console.log(`[${jobId}] Copy saved to JobOutput (if requested)`);

        await runCaptionsStage(jobId);
        console.log(`[${jobId}] Captions saved to JobOutput (if requested)`);
      }

      await runClipsStage(jobId);
      console.log(`[${jobId}] Clips saved to JobOutput (if requested)`);

      await runResolveThumbnailFramesStage(jobId);
      console.log(`[${jobId}] Thumbnail frames resolved (if requested)`);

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
      console.error(`[${jobId}] Pipeline failed:`, err);
      const message = userFacingStorageErrorMessage(err).slice(0, 1000);
      const jobRecord = await prisma.job.update({
        where: { id: jobId },
        data: {
          status: "failed",
          errorMessage: message,
        },
        select: { projectId: true },
      });
      await prisma.project.update({
        where: { id: jobRecord.projectId },
        data: { status: "failed" },
      });
      throw err;
    }
  },
  {
    connection: {
      url: redisUrl,
      maxRetriesPerRequest: null,
    },
    concurrency: 2,
  }
);

worker.on("ready", () => {
  console.log("[repurpo worker] Redis connection ready. Waiting for jobs (queue: \"jobs\").");
});

worker.on("error", (err) => {
  console.error("[repurpo worker] Redis/worker error:", err.message);
});

worker.on("completed", (job) => {
  const ref =
    "jobId" in job.data && job.data.jobId
      ? `jobId: ${job.data.jobId}`
      : "stepJobId" in job.data && job.data.stepJobId
        ? `stepJobId: ${job.data.stepJobId}`
        : "projectId" in job.data && job.data.projectId
          ? `projectId: ${job.data.projectId}`
          : "";
  console.log(`Job ${job.id} (${ref}) completed`);
});

worker.on("failed", (job, err) => {
  console.error(`Job ${job?.id} failed:`, err?.message);
  if (job?.name === JOB_NAME_PREPARE_FRAMES) return;
  if (job?.name === JOB_NAME_ARTIFACT_STEP) return;
  if (job?.data?.jobId) {
    const message = err != null ? userFacingStorageErrorMessage(err) : "Worker error";
    prisma.job
      .update({
        where: { id: job.data.jobId },
        data: {
          status: "failed",
          errorMessage: message.slice(0, 1000),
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
