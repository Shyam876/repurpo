/**
 * Executes one artifact pipeline step (ingest → transcript → analysis → captions → copy).
 * JobOutputs are stored on the root job; step jobs are for retry/status only.
 */
import { prisma } from "../../lib/db";
import { jobsQueue, JOB_NAME_ARTIFACT_STEP } from "../../lib/queue";
import { userFacingStorageErrorMessage } from "../../lib/storage";
import { runIngestStage } from "./ingest";
import { runTranscriptionStage } from "./transcription";
import { runAnalysisStage } from "./analysis";
import { runCaptionsStage } from "./captions";
import { runCopyStage } from "./copy";

export async function runArtifactPipelineStep(stepJobId: string): Promise<void> {
  const stepJob = await prisma.job.findUnique({
    where: { id: stepJobId },
    include: { artifactPipelineRun: true },
  });

  if (!stepJob?.artifactRootJobId || stepJob.pipelineStep == null || stepJob.stepIndex == null) {
    throw new Error(`Invalid artifact step job: ${stepJobId}`);
  }

  const rootId = stepJob.artifactRootJobId;
  const pipelineRun = stepJob.artifactPipelineRun;

  await prisma.job.update({
    where: { id: stepJobId },
    data: {
      status: "analyzing",
      startedAt: new Date(),
      errorMessage: null,
    },
  });

  if (stepJob.stepIndex === 0) {
    await prisma.job.update({
      where: { id: rootId },
      data: { status: "analyzing", startedAt: new Date(), errorMessage: null },
    });
  }

  if (pipelineRun) {
    await prisma.artifactPipelineRun.update({
      where: { id: pipelineRun.id },
      data: {
        status: "running",
        currentStep: stepJob.pipelineStep,
        error: null,
      },
    });
  }

  try {
    switch (stepJob.pipelineStep) {
      case "ingest":
        await runIngestStage(stepJobId);
        break;
      case "transcript":
        await runTranscriptionStage(stepJobId);
        break;
      case "analysis":
        await runAnalysisStage(stepJobId);
        break;
      case "captions":
        await runCaptionsStage(stepJobId);
        break;
      case "copy":
        await runCopyStage(stepJobId);
        break;
      default:
        throw new Error(`Unknown pipeline step: ${stepJob.pipelineStep}`);
    }

    await prisma.job.update({
      where: { id: stepJobId },
      data: {
        status: "completed",
        completedAt: new Date(),
        errorMessage: null,
      },
    });

    const nextJob = await prisma.job.findFirst({
      where: {
        artifactPipelineRunId: pipelineRun?.id,
        stepIndex: stepJob.stepIndex + 1,
      },
    });

    if (nextJob && jobsQueue) {
      await enqueueNextStepWithRetry(nextJob.id);
    } else {
      await prisma.job.update({
        where: { id: rootId },
        data: {
          status: "completed",
          completedAt: new Date(),
          errorMessage: null,
        },
      });
      if (pipelineRun) {
        await prisma.artifactPipelineRun.update({
          where: { id: pipelineRun.id },
          data: {
            status: "completed",
            currentStep: null,
            error: null,
          },
        });
      }
      await prisma.project.update({
        where: { id: stepJob.projectId },
        data: { status: "ready" },
      });
    }
  } catch (err) {
    const message = userFacingStorageErrorMessage(err).slice(0, 1000);
    await prisma.job.update({
      where: { id: stepJobId },
      data: {
        status: "failed",
        errorMessage: message,
      },
    });
    await prisma.job.update({
      where: { id: rootId },
      data: {
        status: "failed",
        errorMessage: message,
      },
    });
    if (pipelineRun) {
      await prisma.artifactPipelineRun.update({
        where: { id: pipelineRun.id },
        data: {
          status: "failed",
          error: message,
        },
      });
    }
    await prisma.project.update({
      where: { id: stepJob.projectId },
      data: { status: "failed" },
    });
    throw err;
  }
}

async function enqueueNextStepWithRetry(nextStepJobId: string): Promise<void> {
  if (!jobsQueue) return;
  const maxAttempts = 3;
  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await jobsQueue.add(
        JOB_NAME_ARTIFACT_STEP,
        { stepJobId: nextStepJobId },
        { jobId: `artifact-step-${nextStepJobId}-${Date.now()}` }
      );
      return;
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      console.error(`[artifact] enqueue next step attempt ${attempt}/${maxAttempts} failed:`, lastErr.message);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(
    `Failed to enqueue next artifact step after ${maxAttempts} attempts: ${lastErr?.message ?? "unknown"}`
  );
}
