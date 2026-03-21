import { prisma } from "../db";
import { jobsQueue, JOB_NAME_ARTIFACT_STEP } from "../queue";
import { ARTIFACT_PIPELINE_STEPS, DEFAULT_ARTIFACT_JOB_CONFIG } from "./constants";

export type StartArtifactPipelineResult = {
  started: boolean;
  pipelineRunId?: string;
  rootJobId?: string;
  firstStepJobId?: string;
  /** Human-readable issues (e.g. no Redis, deduped run). */
  warnings: string[];
};

/**
 * Creates root job + ArtifactPipelineRun + one DB row per pipeline step, then enqueues the first step.
 * Idempotent: if a pipeline is already queued/running for this project, returns existing ids without duplicating enqueue.
 */
export async function startArtifactPipelineForProject(
  projectId: string
): Promise<StartArtifactPipelineResult> {
  const warnings: string[] = [];

  if (!jobsQueue) {
    warnings.push(
      "REDIS_URL is not set — prepare-frames may run but the Tier A+B artifact pipeline (transcript, analysis, copy, captions) was not started. Configure Redis and re-upload or use POST /api/projects/{id}/artifacts/retry after fixing env."
    );
    return { started: false, warnings };
  }

  const existing = await prisma.artifactPipelineRun.findFirst({
    where: { projectId, status: { in: ["queued", "running"] } },
    select: { id: true, rootJobId: true },
  });
  if (existing) {
    const first = await prisma.job.findFirst({
      where: { artifactPipelineRunId: existing.id, stepIndex: 0 },
      select: { id: true },
    });
    if (first) {
      warnings.push(
        "An artifact pipeline is already active for this project. If the worker stalled, use POST /api/projects/{id}/artifacts/retry."
      );
      return {
        started: false,
        pipelineRunId: existing.id,
        rootJobId: existing.rootJobId,
        firstStepJobId: first.id,
        warnings,
      };
    }
  }

  const rootJob = await prisma.job.create({
    data: {
      projectId,
      status: "queued",
      config: DEFAULT_ARTIFACT_JOB_CONFIG as object,
    },
  });

  const run = await prisma.artifactPipelineRun.create({
    data: {
      projectId,
      rootJobId: rootJob.id,
      status: "running",
      currentStep: ARTIFACT_PIPELINE_STEPS[0],
    },
  });

  const stepIds: string[] = [];
  for (let i = 0; i < ARTIFACT_PIPELINE_STEPS.length; i++) {
    const step = ARTIFACT_PIPELINE_STEPS[i];
    const sj = await prisma.job.create({
      data: {
        projectId,
        parentJobId: rootJob.id,
        artifactRootJobId: rootJob.id,
        artifactPipelineRunId: run.id,
        pipelineStep: step,
        stepIndex: i,
        status: "queued",
        config: {},
      },
    });
    stepIds.push(sj.id);
  }

  await prisma.project.update({
    where: { id: projectId },
    data: { status: "processing" },
  });

  const firstStepJobId = stepIds[0]!;
  try {
    await jobsQueue.add(
      JOB_NAME_ARTIFACT_STEP,
      { stepJobId: firstStepJobId },
      { jobId: `artifact-step-${firstStepJobId}` }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    warnings.push(`Failed to enqueue first artifact step: ${msg}`);
    await prisma.artifactPipelineRun.update({
      where: { id: run.id },
      data: { status: "failed", error: msg.slice(0, 1000) },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { status: "failed" },
    });
    return { started: false, pipelineRunId: run.id, rootJobId: rootJob.id, warnings };
  }

  return {
    started: true,
    pipelineRunId: run.id,
    rootJobId: rootJob.id,
    firstStepJobId,
    warnings,
  };
}
