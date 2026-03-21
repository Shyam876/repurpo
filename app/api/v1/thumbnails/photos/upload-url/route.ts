import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getUploadUrl } from "@/lib/storage";

export const runtime = "nodejs";

const ALLOWED_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTOS_PER_PROJECT = 10;

export async function POST(req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const raw = body as { video_id?: unknown; projectId?: unknown; contentType?: unknown };
  const videoId =
    typeof raw.video_id === "string" && raw.video_id.trim()
      ? raw.video_id.trim()
      : typeof raw.projectId === "string" && raw.projectId.trim()
        ? raw.projectId.trim()
        : null;
  const contentType = typeof raw.contentType === "string" ? raw.contentType : "";
  if (!videoId) {
    return NextResponse.json(
      { error: "video_id is required (alias: projectId)" },
      { status: 400 }
    );
  }
  if (!contentType || !ALLOWED_CONTENT_TYPES.has(contentType)) {
    return NextResponse.json({ error: "contentType must be image/jpeg, image/png, or image/webp" }, { status: 400 });
  }

  const project = await prisma.project.findFirst({
    where: { id: videoId, userId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const currentCount = await prisma.videoPhoto.count({
    where: { userId, source: `uploaded_photo:${videoId}` },
  });
  if (currentCount >= MAX_PHOTOS_PER_PROJECT) {
    return NextResponse.json({ error: `Max ${MAX_PHOTOS_PER_PROJECT} photos per project` }, { status: 400 });
  }

  const ext = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
  const photo = await prisma.videoPhoto.create({
    data: {
      userId,
      source: `uploaded_photo:${videoId}`,
      storagePath: `creator/${userId}/video/${videoId}/photos/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`,
      qualityWarning: "pending_analysis",
    },
  });

  const uploadUrl = await getUploadUrl({
    key: photo.storagePath,
    contentType,
    expiresInSeconds: 15 * 60,
  });

  return NextResponse.json({
    photoId: photo.id,
    storageKey: photo.storagePath,
    uploadUrl,
  });
}
