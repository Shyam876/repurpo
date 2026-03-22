import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { buildThumbnailVariantsV1Payload } from "@/lib/thumbnail/api/thumbnailJobResponseV1";

/**
 * GET /api/v1/thumbnails/video/{video_id}
 * Lists variants from the latest **completed** thumbnail generation for this video (project).
 * `video_id` is the project id in this codebase (see Phase 4 integration plan).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { video_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const videoId = params.video_id;

  const project = await prisma.project.findFirst({
    where: { id: videoId, userId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const completedGenerationCount = await prisma.thumbnailGenerationJob.count({
    where: { userId, projectId: videoId, status: "complete" },
  });

  const activeJob = await prisma.thumbnailGenerationJob.findFirst({
    where: {
      userId,
      projectId: videoId,
      status: { notIn: ["complete", "failed"] },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      progress: true,
      estimatedSecondsRemaining: true,
      error: true,
    },
  });

  const job = await prisma.thumbnailGenerationJob.findFirst({
    where: {
      userId,
      projectId: videoId,
      status: "complete",
      briefId: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      briefId: true,
      variantIds: true,
    },
  });

  if (!job?.briefId) {
    return NextResponse.json({
      video_id: videoId,
      job_id: null,
      brief_id: null,
      selected_variant_id: null,
      completed_generation_count: completedGenerationCount,
      /** Generations remaining before the 1 initial + 3 regenerates cap (4 completed jobs max). */
      generations_remaining: Math.max(0, 4 - completedGenerationCount),
      active_job: activeJob,
      variants: [],
    });
  }

  const brief = await prisma.thumbnailBrief.findUnique({
    where: { id: job.briefId },
    select: {
      id: true,
      headlineText: true,
      subText: true,
      archetype: true,
    },
  });

  if (!brief) {
    return NextResponse.json({
      video_id: videoId,
      job_id: job.id,
      brief_id: null,
      selected_variant_id: null,
      completed_generation_count: completedGenerationCount,
      generations_remaining: Math.max(0, 4 - completedGenerationCount),
      active_job: activeJob,
      variants: [],
    });
  }

  const latestSelection = await prisma.thumbnailSelectionEvent.findFirst({
    where: { briefId: brief.id, userId },
    orderBy: { createdAt: "desc" },
    select: { variantId: true },
  });

  const variantsFromDb = await prisma.thumbnailVariant.findMany({
    where: { briefId: brief.id },
    select: {
      id: true,
      variantType: true,
      imageStorageKey: true,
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
    video_id: videoId,
    job_id: job.id,
    brief_id: brief.id,
    selected_variant_id: latestSelection?.variantId ?? null,
    completed_generation_count: completedGenerationCount,
    generations_remaining: Math.max(0, 4 - completedGenerationCount),
    active_job: activeJob,
    variants,
  });
}
