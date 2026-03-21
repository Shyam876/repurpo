import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getObjectBuffer, userFacingStorageErrorMessage } from "@/lib/storage";

export const runtime = "nodejs";

/**
 * GET /api/v1/thumbnails/{variant_id}/preview
 * Same-origin image bytes for <img src> — streams from S3 (no redirect).
 * Redirecting to a presigned URL broke some browsers' <img> loads; polling still uses same paths without presigning.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { variant_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const variantId = params.variant_id;
  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: variantId, userId },
    include: { renders: true },
  });
  if (!variant) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const youtube = variant.renders.find((r) => r.format === "youtube");
  const key = youtube?.storageKey ?? variant.imageStorageKey;
  if (!key) {
    return NextResponse.json({ error: "No rendered image for this variant" }, { status: 404 });
  }

  try {
    const { buffer, contentType } = await getObjectBuffer({ key });
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType ?? "image/png",
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (err) {
    const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
    if (name === "NoSuchKey" || name === "NotFound") {
      return NextResponse.json({ error: "Image missing in storage" }, { status: 404 });
    }
    console.error("[thumbnails/preview] getObjectBuffer failed", { key, err });
    return NextResponse.json(
      { error: userFacingStorageErrorMessage(err) },
      { status: 502 }
    );
  }
}
