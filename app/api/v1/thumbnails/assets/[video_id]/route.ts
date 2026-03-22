import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getDownloadUrl } from "@/lib/storage";

export const runtime = "nodejs";

/**
 * GET /api/v1/thumbnails/assets/:video_id — project id as video_id (blueprint §10.6).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { video_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const projectId = params.video_id;
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const frames = await prisma.videoFrame.findMany({
    where: {
      userId,
      storagePath: { contains: `/video/${projectId}/` },
    },
    orderBy: [{ compositeScore: "desc" }, { sharpnessScore: "desc" }],
    take: 200,
  });

  const photos = await prisma.videoPhoto.findMany({
    where: {
      userId,
      OR: [{ projectId }, { projectId: null }],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const eligible = frames.filter((f) => !f.disqualified);
  const suggested_foreground_id =
    eligible.length > 0 ? eligible[0]!.id : frames.length > 0 ? frames[0]!.id : null;
  const rest = eligible.filter((f) => f.id !== suggested_foreground_id);
  const scenic = (f: (typeof frames)[number]) => (f.scenicScore ?? f.sharpnessScore ?? 0) as number;
  const second =
    rest.sort((a, b) => scenic(b) - scenic(a))[0] ??
    frames.find((f) => f.id !== suggested_foreground_id) ??
    null;
  const suggested_background_id = second?.id ?? null;

  const framePayload = await Promise.all(
    frames.map(async (f) => {
      let preview_url = "";
      try {
        preview_url = await getDownloadUrl({ key: f.storagePath, expiresInSeconds: 3600 });
      } catch {
        preview_url = "";
      }
      return {
        frame_id: f.id,
        timestamp_ms: f.timestampMs,
        preview_url,
        score: f.compositeScore ?? f.sharpnessScore ?? 0,
        face_detected: f.faceDetected,
        disqualified: f.disqualified,
        ...(f.disqualifyReason ? { disqualify_reason: f.disqualifyReason } : {}),
      };
    })
  );

  const photoPayload = await Promise.all(
    photos.map(async (p) => {
      let preview_url = "";
      try {
        preview_url = await getDownloadUrl({ key: p.storagePath, expiresInSeconds: 3600 });
      } catch {
        preview_url = "";
      }
      return {
        photo_id: p.id,
        preview_url,
        storage_path: p.storagePath,
        score: p.score ?? 0,
        face_detected: p.faceDetected ?? false,
        ...(p.qualityWarning ? { quality_warning: p.qualityWarning } : {}),
      };
    })
  );

  return NextResponse.json({
    video_id: projectId,
    frames: framePayload,
    uploaded_photos: photoPayload,
    suggested_foreground_id,
    suggested_background_id,
  });
}
