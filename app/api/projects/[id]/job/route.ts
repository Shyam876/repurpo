import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, JOB_NAME_PROCESS, redisHostForLog } from "@/lib/queue";
import {
  THUMBNAIL_STYLE_IDS,
  DEFAULT_THUMBNAIL_STYLE,
  type ThumbnailStyleId,
} from "@/lib/thumbnails/styles";
import { isLegacyProcessJobThumbnailsDisabled } from "@/lib/thumbnail/feature-flags";

export const runtime = "nodejs";

const ALLOWED_THUMBNAIL_ROLES = ["foreground", "background", "primary"] as const;
/** Max user-selected frames for thumbnails (foreground + background + primary combined). */
const MAX_THUMBNAIL_FRAME_SELECTIONS = 8;

type CreateJobBody = {
  platforms?: string[];
  outputTypes?: string[];
  /** Thumbnail/poster visual style (Priority 2). Defaults to professional when thumbnails/posters requested. */
  thumbnailStyle?: string;
  /** User-selected frames for thumbnails/posters: send timeSeconds + role; worker will extract full-res and upload to S3 at job start. */
  thumbnailFrames?: Array<{ timeSeconds: number; role: string }>;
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
  const wantsThumbnailsOrPosters =
    outputTypes.includes("thumbnails") || outputTypes.includes("posters");
  const rawStyle = typeof body.thumbnailStyle === "string" ? body.thumbnailStyle.trim() : undefined;
  const thumbnailStyle = rawStyle
    ? THUMBNAIL_STYLE_IDS.includes(rawStyle as ThumbnailStyleId)
      ? rawStyle
      : DEFAULT_THUMBNAIL_STYLE
    : wantsThumbnailsOrPosters
      ? DEFAULT_THUMBNAIL_STYLE
      : undefined;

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

  if (isLegacyProcessJobThumbnailsDisabled() && outputTypes.includes("thumbnails")) {
    return NextResponse.json(
      {
        error:
          "Legacy processJob thumbnails are disabled (THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE). Use Track B/C: open the project page and run Thumbnail v1 (POST /api/v1/thumbnails/generate with video_id).",
        code: "LEGACY_THUMBNAILS_DISABLED",
      },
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

  const projectId = params.id;
  const existingFrames = Array.isArray(project.candidateFrames)
    ? (project.candidateFrames as { timeSeconds: number }[])
    : [];
  const validTimes = new Set(existingFrames.map((f) => f.timeSeconds));

  let thumbnailFrames: Array<{ timeSeconds: number; role: string }> | undefined;
  if (Array.isArray(body.thumbnailFrames) && body.thumbnailFrames.length > 0) {
    if (body.thumbnailFrames.length > MAX_THUMBNAIL_FRAME_SELECTIONS) {
      return NextResponse.json(
        { error: `At most ${MAX_THUMBNAIL_FRAME_SELECTIONS} frames can be selected for thumbnails.` },
        { status: 400 }
      );
    }
    thumbnailFrames = body.thumbnailFrames
      .filter(
        (f) =>
          typeof f.timeSeconds === "number" &&
          Number.isFinite(f.timeSeconds) &&
          f.timeSeconds >= 0 &&
          validTimes.has(f.timeSeconds) &&
          typeof f.role === "string" &&
          ALLOWED_THUMBNAIL_ROLES.includes(f.role as (typeof ALLOWED_THUMBNAIL_ROLES)[number])
      )
      .map((f) => ({ timeSeconds: f.timeSeconds, role: f.role }));
    if (thumbnailFrames.length === 0) thumbnailFrames = undefined;
  }

  const jobConfig: {
    platforms: string[];
    outputTypes: string[];
    thumbnailStyle?: string;
    thumbnailFrames?: Array<{ timeSeconds: number; role: string }>;
  } = { platforms, outputTypes };
  if (thumbnailStyle) {
    jobConfig.thumbnailStyle = thumbnailStyle;
  }
  if (thumbnailFrames?.length) {
    jobConfig.thumbnailFrames = thumbnailFrames;
  }

  const job = await prisma.job.create({
    data: {
      projectId: project.id,
      status: "queued",
      config: jobConfig,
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

