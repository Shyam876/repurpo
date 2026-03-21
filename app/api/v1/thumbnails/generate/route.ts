import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, redisHostForLog, JOB_NAME_THUMBNAIL_GENERATE } from "@/lib/queue";

export const runtime = "nodejs";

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

