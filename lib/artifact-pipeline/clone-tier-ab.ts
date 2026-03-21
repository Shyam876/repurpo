import { prisma } from "../db";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_CAPTIONS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_TRANSCRIPT,
} from "../job-output-types";

/**
 * If the post-upload artifact pipeline completed for this project, copy Tier A+B JobOutputs
 * from the artifact root job onto the legacy process job so we don't re-run ASR/LLM.
 * Also clones per-platform copy rows (platform !== "").
 */
export async function cloneArtifactTierABToProcessJob(
  projectId: string,
  targetJobId: string
): Promise<boolean> {
  const run = await prisma.artifactPipelineRun.findFirst({
    where: { projectId, status: "completed" },
    orderBy: { createdAt: "desc" },
    select: { rootJobId: true },
  });
  if (!run) return false;

  const sourceOutputs = await prisma.jobOutput.findMany({
    where: {
      jobId: run.rootJobId,
      OR: [
        {
          outputType: {
            in: [
              OUTPUT_TYPE_TRANSCRIPT,
              OUTPUT_TYPE_ANALYSIS_CHAPTERS,
              OUTPUT_TYPE_ANALYSIS_MOMENTS,
              OUTPUT_TYPE_CAPTIONS,
            ],
          },
        },
        { outputType: OUTPUT_TYPE_COPY },
      ],
    },
  });

  if (sourceOutputs.length === 0) return false;

  for (const o of sourceOutputs) {
    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId: targetJobId,
          outputType: o.outputType,
          platform: o.platform,
        },
      },
      create: {
        jobId: targetJobId,
        outputType: o.outputType,
        platform: o.platform,
        payload: o.payload as object,
      },
      update: {
        payload: o.payload as object,
        updatedAt: new Date(),
      },
    });
  }

  return true;
}
