import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, JOB_NAME_THUMBNAIL_GENERATE, redisHostForLog } from "@/lib/queue";
import { isHybridThumbnailPipelineEnabled } from "@/lib/thumbnail/feature-flags";
import { THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION } from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";

export const runtime = "nodejs";

const REGEN_LIMIT = Number(process.env.THUMBNAIL_REGEN_LIMIT ?? "3") || 3;

/**
 * POST /api/v1/thumbnails/brief/:brief_id/regenerate — enqueue a new hybrid job for the same brief lineage (blueprint §20).
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: { brief_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!isHybridThumbnailPipelineEnabled()) {
    return NextResponse.json({ error: "Hybrid pipeline is not enabled" }, { status: 400 });
  }

  const brief = await prisma.thumbnailBrief.findFirst({
    where: { id: params.brief_id, userId },
    include: { variants: true },
  });
  if (!brief) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (brief.schemaVersion !== THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION) {
    return NextResponse.json({ error: "Brief is not hybrid" }, { status: 400 });
  }

  const maxRegen = Math.max(...brief.variants.map((v) => v.regenerationCount), 0);
  if (maxRegen >= REGEN_LIMIT) {
    return NextResponse.json({ error: "Regeneration limit reached", code: "REGEN_LIMIT" }, { status: 429 });
  }

  const projectId = brief.sourceProjectId;
  if (!projectId) {
    return NextResponse.json({ error: "Brief has no source project" }, { status: 400 });
  }

  const thumbnailJob = await prisma.thumbnailGenerationJob.create({
    data: {
      userId,
      projectId,
      status: "queued",
      progress: 0,
      error: null,
      hybridPipelineVersion: "hybrid-v1",
    },
  });

  await prisma.thumbnailBrief.update({
    where: { id: brief.id },
    data: { generationJobId: thumbnailJob.id },
  });

  await prisma.thumbnailVariant.updateMany({
    where: { briefId: brief.id },
    data: { regenerationCount: { increment: 1 } },
  });

  try {
    if (!jobsQueue) throw new Error("REDIS_URL not configured");
    await jobsQueue.add(JOB_NAME_THUMBNAIL_GENERATE, { thumbnailJobId: thumbnailJob.id }, { jobId: thumbnailJob.id });
    console.log(`[api/v1/thumbnails/brief/regenerate] Enqueued ${thumbnailJob.id}. Redis: ${redisHostForLog()}`);
  } catch (e) {
    await prisma.thumbnailGenerationJob.update({
      where: { id: thumbnailJob.id },
      data: { status: "failed", error: e instanceof Error ? e.message : String(e) },
    });
    return NextResponse.json({ error: "Failed to enqueue job" }, { status: 500 });
  }

  return NextResponse.json({ job_id: thumbnailJob.id, jobId: thumbnailJob.id }, { status: 201 });
}
