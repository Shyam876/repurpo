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
      variants: [],
    });
  }

  const brief = await prisma.thumbnailBrief.findUnique({
    where: { id: job.briefId },
    select: {
      id: true,
      headlineText: true,
      archetype: true,
    },
  });

  if (!brief) {
    return NextResponse.json({
      video_id: videoId,
      job_id: job.id,
      variants: [],
    });
  }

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
    variantIdsOrdered: job.variantIds ?? [],
    rows: variantsFromDb,
  });

  return NextResponse.json({
    video_id: videoId,
    job_id: job.id,
    brief_id: brief.id,
    variants,
  });
}
