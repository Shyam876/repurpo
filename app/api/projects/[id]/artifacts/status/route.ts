import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_CAPTIONS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_TRANSCRIPT,
  PLATFORM_JOB_LEVEL,
  type AnalysisChaptersPayload,
  type AnalysisMomentsPayload,
  type CaptionsPayload,
  type CopyPayload,
  type TranscriptPayload,
} from "@/lib/job-output-types";

export const runtime = "nodejs";

/**
 * GET /api/projects/[id]/artifacts/status
 * Latest artifact pipeline run (post-upload Tier A+B) with per-step status for UI progress.
 */
export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const run = await prisma.artifactPipelineRun.findFirst({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    include: {
      rootJob: {
        select: { id: true, status: true, errorMessage: true },
      },
      stepJobs: {
        orderBy: { stepIndex: "asc" },
        select: {
          id: true,
          pipelineStep: true,
          stepIndex: true,
          status: true,
          errorMessage: true,
          startedAt: true,
          completedAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!run) {
    return NextResponse.json({ pipeline: null });
  }

  const rootJobId = run.rootJob.id;
  const outputs = await prisma.jobOutput.findMany({
    where: { jobId: rootJobId },
    select: { outputType: true, platform: true, payload: true },
  });

  let summary: {
    transcriptSegmentCount: number | null;
    language: string | null;
    chapterCount: number | null;
    momentCount: number | null;
    captionsReady: boolean;
    captionsSrtKey: string | null;
    copyTitlePreview: string | null;
    copyPlatform: string | null;
    chapterTitlesSample: string[];
    momentLabelsSample: string[];
  } | null = null;

  if (run.status === "completed") {
    const tr = outputs.find(
      (o) => o.outputType === OUTPUT_TYPE_TRANSCRIPT && o.platform === PLATFORM_JOB_LEVEL
    );
    const ch = outputs.find(
      (o) => o.outputType === OUTPUT_TYPE_ANALYSIS_CHAPTERS && o.platform === PLATFORM_JOB_LEVEL
    );
    const mo = outputs.find(
      (o) => o.outputType === OUTPUT_TYPE_ANALYSIS_MOMENTS && o.platform === PLATFORM_JOB_LEVEL
    );
    const cap = outputs.find(
      (o) => o.outputType === OUTPUT_TYPE_CAPTIONS && o.platform === PLATFORM_JOB_LEVEL
    );
    const copyRows = outputs.filter((o) => o.outputType === OUTPUT_TYPE_COPY);
    const youtubeCopy = copyRows.find((o) => o.platform === "youtube") ?? copyRows[0];

    const tp = tr?.payload as unknown as TranscriptPayload | undefined;
    const cp = ch?.payload as unknown as AnalysisChaptersPayload | undefined;
    const mp = mo?.payload as unknown as AnalysisMomentsPayload | undefined;
    const capP = cap?.payload as unknown as CaptionsPayload | undefined;
    const yp = youtubeCopy?.payload as unknown as CopyPayload | undefined;

    summary = {
      transcriptSegmentCount: tp?.segments?.length ?? null,
      language: tp?.language ?? null,
      chapterCount: cp?.chapters?.length ?? null,
      momentCount: mp?.moments?.length ?? null,
      captionsReady: Boolean(capP?.srtStorageKey),
      captionsSrtKey: capP?.srtStorageKey ?? null,
      copyTitlePreview: yp?.titles?.[0] ?? null,
      copyPlatform: youtubeCopy?.platform ?? null,
      chapterTitlesSample: (cp?.chapters ?? []).slice(0, 3).map((c) => c.title),
      momentLabelsSample: (mp?.moments ?? []).slice(0, 4).map((m) => m.label || m.type || "Moment"),
    };
  }

  return NextResponse.json({
    pipeline: {
      id: run.id,
      status: run.status,
      currentStep: run.currentStep,
      error: run.error,
      rootJob: run.rootJob,
      steps: run.stepJobs.map((s) => ({
        id: s.id,
        step: s.pipelineStep,
        stepIndex: s.stepIndex,
        status: s.status,
        error: s.errorMessage,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        updatedAt: s.updatedAt,
      })),
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      summary,
    },
  });
}
