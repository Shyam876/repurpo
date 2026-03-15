import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, JOB_NAME_PROCESS, redisHostForLog } from "@/lib/queue";

type CreateJobBody = {
  platforms?: string[];
  outputTypes?: string[];
};

const ALLOWED_PLATFORMS = [
  "youtube",
  "tiktok",
  "instagram_reels",
  "linkedin",
] as const;

const ALLOWED_OUTPUT_TYPES = [
  "transcript",
  "copy",
  "captions",
  "clips",
  "thumbnails",
  "posters",
  "edit_suggestions",
] as const;

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: CreateJobBody;
  try {
    body = (await req.json()) as CreateJobBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const platforms = Array.isArray(body.platforms)
    ? body.platforms.map(String).filter(Boolean)
    : [];
  const outputTypes = Array.isArray(body.outputTypes)
    ? body.outputTypes.map(String).filter(Boolean)
    : [];

  const invalidPlatforms = platforms.filter(
    (p) => !ALLOWED_PLATFORMS.includes(p as (typeof ALLOWED_PLATFORMS)[number])
  );
  const invalidOutputTypes = outputTypes.filter(
    (t) =>
      !ALLOWED_OUTPUT_TYPES.includes(
        t as (typeof ALLOWED_OUTPUT_TYPES)[number]
      )
  );

  if (invalidPlatforms.length > 0 || invalidOutputTypes.length > 0) {
    return NextResponse.json(
      {
        error:
          "One or more provided platforms/outputTypes are not supported for this job.",
      },
      { status: 400 }
    );
  }

  if (platforms.length === 0 || outputTypes.length === 0) {
    return NextResponse.json(
      { error: "platforms[] and outputTypes[] are required and cannot be empty" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (!project.sourceStorageKey && !project.sourceUrl) {
    return NextResponse.json(
      { error: "Project does not have a source video yet" },
      { status: 400 }
    );
  }

  if (!project.sourceStorageKey) {
    return NextResponse.json(
      {
        error:
          "Upload a video first. URL-based sources are not yet supported for processing.",
      },
      { status: 400 }
    );
  }

  const job = await prisma.job.create({
    data: {
      projectId: project.id,
      status: "queued",
      config: {
        platforms,
        outputTypes,
      },
      creditsReserved: 0,
      creditsDeducted: 0,
    },
  });

  try {
    if (!jobsQueue) {
      throw new Error(
        "Job queue is not configured. Ensure REDIS_URL is set before creating jobs."
      );
    }

    const bullJob = await jobsQueue.add(JOB_NAME_PROCESS, { jobId: job.id });
    const waitingCount = await jobsQueue.getWaitingCount();
    console.log(
      `[api] Job ${job.id} enqueued. Redis: ${redisHostForLog()}, BullMQ id: ${bullJob?.id ?? "—"}, queue waiting count: ${waitingCount}. Worker should log "[${job.id}] Job received" within seconds.`
    );
  } catch (err) {
    // Best-effort rollback-like behavior: mark job as failed if enqueueing breaks.
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: "failed",
        errorMessage:
          err instanceof Error ? err.message : "Failed to enqueue job",
      },
    });

    return NextResponse.json(
      { error: "Failed to enqueue job" },
      { status: 500 }
    );
  }

  return NextResponse.json({ jobId: job.id }, { status: 201 });
}

