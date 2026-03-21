/**
 * Transcription stage: extract audio, call provider (Whisper or AssemblyAI), store transcript in JobOutput.
 * Day 5 Task 4 — see docs/day5_tasks.md.
 */
import { mkdtemp, rm, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { getTranscriptionProvider } from "../../lib/transcription";
import { extractAudioForTranscription } from "./audio";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  PLATFORM_JOB_LEVEL,
  type TranscriptPayload,
} from "../../lib/job-output-types";
import { getArtifactOutputJobId } from "../../lib/artifact-pipeline/resolve";

/**
 * Run the transcription stage: download video, extract audio, transcribe, upsert JobOutput.
 * Uses TRANSCRIPTION_PROVIDER (whisper | assemblyai) to choose the implementation.
 */
export async function runTranscriptionStage(jobId: string): Promise<void> {
  const outputJobId = await getArtifactOutputJobId(jobId);
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job?.project) {
    throw new Error(`Job or project not found: ${jobId}`);
  }

  const project = job.project;
  const storageKey = project.sourceStorageKey;

  if (!storageKey) {
    throw new Error(
      `Project ${project.id} has no sourceStorageKey. Upload a video first.`
    );
  }

  let tempDir: string | null = null;

  try {
    const videoPath = await getProjectVideoPath(project.id, storageKey);
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-transcribe-"));

    const { audioPath } = await extractAudioForTranscription(videoPath);

    try {
      const provider = getTranscriptionProvider();
      const transcript: TranscriptPayload =
        await provider.transcribe(audioPath);

      await prisma.jobOutput.upsert({
        where: {
          jobId_outputType_platform: {
            jobId: outputJobId,
            outputType: OUTPUT_TYPE_TRANSCRIPT,
            platform: PLATFORM_JOB_LEVEL,
          },
        },
        create: {
          jobId: outputJobId,
          outputType: OUTPUT_TYPE_TRANSCRIPT,
          platform: PLATFORM_JOB_LEVEL,
          payload: transcript as object,
        },
        update: {
          payload: transcript as object,
          updatedAt: new Date(),
        },
      });
    } finally {
      try {
        await unlink(audioPath);
      } catch {
        // ignore if already deleted or missing
      }
    }
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Transcription: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
