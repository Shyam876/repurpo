import { prisma } from "../db";
import { jobsQueue, JOB_NAME_ARTIFACT_STEP } from "../queue";

/**
 * Re-enqueue the first incomplete artifact pipeline step (queued, analyzing, or failed).
 * Use when the worker dropped a BullMQ job or after fixing env.
 */
export async function enqueueArtifactPipelineRetry(projectId: string): Promise<{
  ok: boolean;
  stepJobId?: string;
  message?: string;
}> {
  if (!jobsQueue) {
    return { ok: false, message: "REDIS_URL is not set; cannot enqueue artifact steps." };
  }

  const run = await prisma.artifactPipelineRun.findFirst({
    where: { projectId, status: { in: ["queued", "running", "failed"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!run) {
    return { ok: false, message: "No artifact pipeline found for this project." };
  }

  const steps = await prisma.job.findMany({
    where: { artifactPipelineRunId: run.id },
    orderBy: { stepIndex: "asc" },
    select: { id: true, status: true, stepIndex: true, pipelineStep: true },
  });

  const target = steps.find((s) => s.status !== "completed");
  if (!target) {
    return { ok: false, message: "All artifact steps are already completed." };
  }

  if (target.status === "completed") {
    return { ok: false, message: "Nothing to retry." };
  }

  await prisma.job.update({
    where: { id: target.id },
    data: {
      status: "queued",
      errorMessage: null,
    },
  });

  await prisma.artifactPipelineRun.update({
    where: { id: run.id },
    data: {
      status: "running",
      error: null,
      currentStep: target.pipelineStep,
    },
  });

  await jobsQueue.add(
    JOB_NAME_ARTIFACT_STEP,
    { stepJobId: target.id },
    { jobId: `artifact-step-${target.id}-${Date.now()}` }
  );

  return { ok: true, stepJobId: target.id };
}
