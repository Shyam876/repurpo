/**
 * Copy stage: LLM-generated titles, descriptions, tags/hashtags per platform.
 * Day 6 Task 4 — see docs/day6_tasks.md.
 */
import { prisma } from "../../lib/db";
import { generateCopyForPlatform } from "../../lib/copy/generate";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_COPY,
  PLATFORM_JOB_LEVEL,
  type TranscriptPayload,
  type AnalysisChaptersPayload,
} from "../../lib/job-output-types";
import { getArtifactOutputJobId, getArtifactRootJobIdForConfig } from "../../lib/artifact-pipeline/resolve";

type JobConfig = { platforms?: string[]; outputTypes?: string[] };

/**
 * Run the copy stage: read transcript + chapters, generate copy per platform, upsert JobOutputs.
 * Skips if job config does not request "copy".
 */
export async function runCopyStage(jobId: string): Promise<void> {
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
  if (!outputTypes.includes("copy")) {
    return;
  }

  const platforms = Array.isArray(config?.platforms)
    ? (config.platforms as string[]).filter(Boolean)
    : [];
  if (platforms.length === 0) {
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

  const chaptersOutput = await prisma.jobOutput.findUnique({
    where: {
      jobId_outputType_platform: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
  });

  if (!chaptersOutput) {
    throw new Error(
      `No chapters found for job ${jobId}. Run analysis stage first.`
    );
  }

  const transcript = transcriptOutput.payload as unknown as TranscriptPayload;
  const chapters = chaptersOutput.payload as unknown as AnalysisChaptersPayload;
  if (!transcript?.segments || !chapters?.chapters) {
    throw new Error(`Invalid transcript or chapters payload for job ${jobId}`);
  }

  for (const platform of platforms) {
    const copyPayload = await generateCopyForPlatform(
      transcript,
      chapters,
      platform
    );

    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId: outputJobId,
          outputType: OUTPUT_TYPE_COPY,
          platform,
        },
      },
      create: {
        jobId: outputJobId,
        outputType: OUTPUT_TYPE_COPY,
        platform,
        payload: copyPayload as object,
      },
      update: {
        payload: copyPayload as object,
        updatedAt: new Date(),
      },
    });
  }
}
