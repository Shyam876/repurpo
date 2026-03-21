/**
 * Analysis stage: LLM-derived chapters and highlight moments from transcript.
 * Day 5 Task 5 — see docs/day5_tasks.md.
 */
import { prisma } from "../../lib/db";
import { analyzeTranscriptForStructure } from "../../lib/analysis/analyze";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  PLATFORM_JOB_LEVEL,
  type TranscriptPayload,
} from "../../lib/job-output-types";
import { getArtifactOutputJobId } from "../../lib/artifact-pipeline/resolve";

/**
 * Run the analysis stage: read transcript JobOutput, call Claude for chapters and moments, upsert JobOutputs.
 * Requires transcript to exist for the job (run runTranscriptionStage first).
 */
export async function runAnalysisStage(jobId: string): Promise<void> {
  const outputJobId = await getArtifactOutputJobId(jobId);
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
  const { chapters, moments } = await analyzeTranscriptForStructure(transcript);

  await prisma.jobOutput.upsert({
    where: {
      jobId_outputType_platform: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
    create: {
      jobId: outputJobId,
      outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
      platform: PLATFORM_JOB_LEVEL,
      payload: { chapters },
    },
    update: {
      payload: { chapters },
      updatedAt: new Date(),
    },
  });

  await prisma.jobOutput.upsert({
    where: {
      jobId_outputType_platform: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_ANALYSIS_MOMENTS,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
    create: {
      jobId: outputJobId,
      outputType: OUTPUT_TYPE_ANALYSIS_MOMENTS,
      platform: PLATFORM_JOB_LEVEL,
      payload: { moments },
    },
    update: {
      payload: { moments },
      updatedAt: new Date(),
    },
  });
}
