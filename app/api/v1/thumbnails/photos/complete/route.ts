import { NextRequest, NextResponse } from "next/server";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { s3 } from "@/lib/storage";

export const runtime = "nodejs";

const BUCKET = process.env.S3_BUCKET;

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
  const { photoId } = body as { photoId?: string };
  if (!photoId || typeof photoId !== "string") {
    return NextResponse.json({ error: "photoId is required" }, { status: 400 });
  }
  if (!BUCKET) return NextResponse.json({ error: "S3 not configured" }, { status: 500 });

  const photo = await prisma.videoPhoto.findFirst({
    where: { id: photoId, userId },
    select: { id: true, storagePath: true, source: true },
  });
  if (!photo) return NextResponse.json({ error: "Photo not found" }, { status: 404 });

  try {
    await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: photo.storagePath }));
  } catch {
    return NextResponse.json({ error: "Uploaded photo object not found in storage" }, { status: 400 });
  }

  await prisma.videoPhoto.update({
    where: { id: photo.id },
    data: {
      qualityWarning: null,
      source: photo.source,
    },
  });

  return NextResponse.json({ ok: true });
}
