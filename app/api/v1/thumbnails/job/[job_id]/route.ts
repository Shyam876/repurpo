import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { buildThumbnailVariantsV1Payload } from "@/lib/thumbnail/api/thumbnailJobResponseV1";
import { getSubjectPipelineMode } from "@/lib/thumbnail/hybrid/segmentation/subject-mode";

export async function GET(
  _req: NextRequest,
  { params }: { params: { job_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const jobId = params.job_id;

  const job = await prisma.thumbnailGenerationJob.findFirst({
    where: { id: jobId, userId },
    select: {
      id: true,
      status: true,
      progress: true,
      estimatedSecondsRemaining: true,
      error: true,
      briefId: true,
      variantIds: true,
      currentStage: true,
      fallbackUsed: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const segmentation =
    job.briefId != null
      ? await prisma.thumbnailSegmentationResult.findMany({
          where: { briefId: job.briefId },
          select: {
            assetId: true,
            provider: true,
            validationCode: true,
            degraded: true,
            subjectPipeline: true,
            cropRectSource: true,
            detectorConfidence: true,
          },
        })
      : [];

  const base: Record<string, unknown> = {
    job_id: job.id,
    id: job.id,
    status: job.status,
    progress: job.progress ?? 0,
    estimated_seconds_remaining: job.estimatedSecondsRemaining ?? null,
    current_stage: job.currentStage ?? null,
    fallback_used: job.fallbackUsed ?? null,
    error: job.error ?? null,
    variants: null,
    subject_pipeline_mode: getSubjectPipelineMode(),
    segmentation:
      job.briefId == null
        ? null
        : {
            any_degraded: segmentation.some((r) => r.degraded),
            assets: segmentation.map((r) => ({
              asset_id: r.assetId,
              provider: r.provider,
              validation_code: r.validationCode ?? null,
              degraded: r.degraded ?? false,
              subject_pipeline: r.subjectPipeline ?? null,
              crop_rect_source: r.cropRectSource ?? null,
              detector_confidence: r.detectorConfidence ?? null,
            })),
          },
  };

  if (job.status !== "complete" || !job.briefId) {
    return NextResponse.json(base);
  }

  const brief = await prisma.thumbnailBrief.findUnique({
    where: { id: job.briefId },
    select: {
      id: true,
      headlineText: true,
      subText: true,
      archetype: true,
      emotionTarget: true,
    },
  });

  if (!brief) {
    return NextResponse.json({
      ...base,
      status: "failed",
      progress: 100,
      estimated_seconds_remaining: null,
      error: "Brief missing for completed thumbnail job",
      variants: null,
    });
  }

  const variantsFromDb = await prisma.thumbnailVariant.findMany({
    where: { briefId: brief.id },
    select: {
      id: true,
      variantType: true,
      imageStorageKey: true,
      imageContrastRatio: true,
      headlineTextOverride: true,
      subTextOverride: true,
      renders: { select: { format: true, storageKey: true } },
    },
  });

  const variants = buildThumbnailVariantsV1Payload({
    briefId: brief.id,
    archetype: brief.archetype,
    headlineText: brief.headlineText,
    subText: brief.subText,
    variantIdsOrdered: job.variantIds ?? [],
    rows: variantsFromDb,
  });

  return NextResponse.json({
    ...base,
    status: job.status,
    progress: job.progress ?? 100,
    estimated_seconds_remaining: job.estimatedSecondsRemaining ?? 0,
    error: job.error ?? null,
    variants,
  });
}
