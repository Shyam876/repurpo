/**
 * Captions stage: generate full-video SRT from transcript, upload to S3, save ref in JobOutput.
 * Day 6 Task 5 — see docs/day6_tasks.md.
 */
import { prisma } from "../../lib/db";
import { uploadBuffer } from "../../lib/storage";
import { transcriptToSrt } from "../../lib/captions/srt";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_CAPTIONS,
  PLATFORM_JOB_LEVEL,
  type TranscriptPayload,
} from "../../lib/job-output-types";
import { getArtifactOutputJobId, getArtifactRootJobIdForConfig } from "../../lib/artifact-pipeline/resolve";

type JobConfig = { outputTypes?: string[] };

const CAPTIONS_KEY_PREFIX = "jobs";
const CAPTIONS_KEY_SUFFIX = "outputs/captions/main.srt";

/**
 * Run the captions stage: read transcript, build SRT, upload to S3, upsert JobOutput.
 * Skips if job config does not request "captions".
 */
export async function runCaptionsStage(jobId: string): Promise<void> {
  const outputJobId = await getArtifactOutputJobId(jobId);
  const configJobId = await getArtifactRootJobIdForConfig(jobId);
  const job = await prisma.job.findUnique({
    where: { id: configJobId },
    select: { config: true },
  });

  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }

  const config = job.config as JobConfig | null;
  const outputTypes = Array.isArray(config?.outputTypes)
    ? (config.outputTypes as string[])
    : [];
  if (!outputTypes.includes("captions")) {
    return;
  }

  const transcriptOutput = await prisma.jobOutput.findUnique({
    where: {
      jobId_outputType_platform: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_TRANSCRIPT,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
  });

  if (!transcriptOutput) {
    throw new Error(
      `No transcript found for job ${jobId}. Run transcription stage first.`
    );
  }

  const payload = transcriptOutput.payload as unknown;
  if (!payload || typeof payload !== "object" || !("segments" in payload)) {
    throw new Error(`Invalid transcript payload for job ${jobId}`);
  }

  const transcript = payload as TranscriptPayload;
  const srtContent = transcriptToSrt(transcript.segments);
  const key = `${CAPTIONS_KEY_PREFIX}/${outputJobId}/${CAPTIONS_KEY_SUFFIX}`;

  await uploadBuffer({
    key,
    body: srtContent,
    contentType: "application/x-subrip",
  });

  const captionsPayload = { srtStorageKey: key };

  await prisma.jobOutput.upsert({
    where: {
      jobId_outputType_platform: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_CAPTIONS,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
    create: {
      jobId: outputJobId,
      outputType: OUTPUT_TYPE_CAPTIONS,
      platform: PLATFORM_JOB_LEVEL,
      payload: captionsPayload as object,
    },
    update: {
      payload: captionsPayload as object,
      updatedAt: new Date(),
    },
  });
}
