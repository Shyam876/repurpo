import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, redisHostForLog, JOB_NAME_THUMBNAIL_GENERATE } from "@/lib/queue";
import { isHybridThumbnailPipelineEnabled } from "@/lib/thumbnail/feature-flags";
import { createHybridThumbnailJob } from "@/lib/thumbnail/hybrid/enqueue-hybrid-generation";

export const runtime = "nodejs";

/** Doc: 1 initial generation + max 3 regenerates per video. */
const MAX_COMPLETED_THUMBNAIL_JOBS_PER_VIDEO = 4;

/** Mitigate queue spam when jobs keep failing (cost + ops). */
const MAX_FAILED_THUMBNAIL_JOBS_PER_VIDEO_PER_DAY = 5;
const FAILED_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const raw = body as { video_id?: unknown; projectId?: unknown };
  const videoId =
    typeof raw.video_id === "string" && raw.video_id.trim()
      ? raw.video_id.trim()
      : typeof raw.projectId === "string" && raw.projectId.trim()
        ? raw.projectId.trim()
        : null;
  if (!videoId) {
    return NextResponse.json(
      { error: "video_id is required (alias: projectId for backwards compatibility)" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: videoId, userId },
    select: { id: true, sourceStorageKey: true, durationSeconds: true, title: true },
  });

  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  if (!project.sourceStorageKey) {
    return NextResponse.json({ error: "Project has no uploaded source video" }, { status: 400 });
  }

  const failedRecent = await prisma.thumbnailGenerationJob.count({
    where: {
      projectId: project.id,
      userId,
      status: "failed",
      createdAt: { gte: new Date(Date.now() - FAILED_WINDOW_MS) },
    },
  });
  if (failedRecent >= MAX_FAILED_THUMBNAIL_JOBS_PER_VIDEO_PER_DAY) {
    return NextResponse.json(
      {
        error:
          "Too many failed thumbnail generations for this video in the last 24 hours. Resolve the error shown on the last job (e.g. missing transcript) or try again later.",
        code: "FAILED_ATTEMPT_LIMIT",
      },
      { status: 429 }
    );
  }

  const completedCount = await prisma.thumbnailGenerationJob.count({
    where: { projectId: project.id, userId, status: "complete" },
  });
  if (completedCount >= MAX_COMPLETED_THUMBNAIL_JOBS_PER_VIDEO) {
    return NextResponse.json(
      {
        error:
          "Maximum thumbnail generations for this video (1 initial + 3 regenerates). Try editing text on a variant instead.",
        code: "REGENERATE_LIMIT",
      },
      { status: 429 }
    );
  }

  const inFlight = await prisma.thumbnailGenerationJob.findFirst({
    where: {
      projectId: project.id,
      userId,
      status: { notIn: ["complete", "failed"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (inFlight) {
    return NextResponse.json(
      {
        error: "A thumbnail generation job is already in progress for this video.",
        code: "JOB_IN_PROGRESS",
        job_id: inFlight.id,
        jobId: inFlight.id,
      },
      { status: 409 }
    );
  }

  const hybridBody = body as {
    foreground_assets?: Array<{
      asset_id: string;
      asset_type: "frame" | "photo";
      role: "primary_subject" | "secondary_subject" | "product";
    }>;
    background_source_id?: string | null;
  };

  if (isHybridThumbnailPipelineEnabled() && Array.isArray(hybridBody.foreground_assets)) {
    if (hybridBody.foreground_assets.length === 0) {
      return NextResponse.json(
        { error: "foreground_assets is required and non-empty for hybrid generation" },
        { status: 400 }
      );
    }
    try {
      const created = await createHybridThumbnailJob({
        userId,
        projectId: project.id,
        projectTitle: project.title ?? null,
        body: {
          foreground_assets: hybridBody.foreground_assets,
          background_source_id: hybridBody.background_source_id ?? null,
        },
      });
      return NextResponse.json(
        {
          job_id: created.jobId,
          jobId: created.jobId,
          estimated_seconds: created.estimatedSeconds,
        },
        { status: 201 }
      );
    } catch (e) {
      const code = e instanceof Error ? e.message : String(e);
      if (code === "MISSING_FOREGROUND" || code === "INVALID_FOREGROUND_ASSET") {
        return NextResponse.json({ error: "Invalid or forbidden asset", code: "INVALID_ASSET" }, { status: 403 });
      }
      if (code === "INVALID_BACKGROUND_SOURCE") {
        return NextResponse.json({ error: "Invalid background_source_id", code: "INVALID_BACKGROUND" }, { status: 400 });
      }
      if (code === "SPLIT_PANEL_REQUIRES_TWO") {
        return NextResponse.json(
          { error: "split_panel requires two subjects", code: "split_panel_requires_two_subjects" },
          { status: 400 }
        );
      }
      if (code === "QUEUE_UNAVAILABLE") {
        return NextResponse.json({ error: "Job queue is not configured" }, { status: 500 });
      }
      throw e;
    }
  }

  const thumbnailJob = await prisma.thumbnailGenerationJob.create({
    data: {
      userId,
      projectId: project.id,
      status: "queued",
      progress: 0,
      error: null,
    },
  });

  try {
    if (!jobsQueue) {
      throw new Error("Job queue is not configured. Ensure REDIS_URL is set.");
    }
    await jobsQueue.add(
      JOB_NAME_THUMBNAIL_GENERATE,
      { thumbnailJobId: thumbnailJob.id },
      { jobId: thumbnailJob.id }
    );

    console.log(
      `[api/v1/thumbnails] Enqueued job ${thumbnailJob.id}. Redis: ${redisHostForLog()}`
    );
  } catch (err) {
    await prisma.thumbnailGenerationJob.update({
      where: { id: thumbnailJob.id },
      data: { status: "failed", error: err instanceof Error ? err.message : String(err) },
    });
    return NextResponse.json({ error: "Failed to enqueue thumbnail job" }, { status: 500 });
  }

  return NextResponse.json({ job_id: thumbnailJob.id, jobId: thumbnailJob.id }, { status: 201 });
}

