import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getDownloadUrl } from "@/lib/storage";

export const runtime = "nodejs";

const FORMAT_TO_DIMENSIONS = {
  youtube: { width: 1280, height: 720 },
  instagram: { width: 1080, height: 1080 },
  linkedin: { width: 1200, height: 628 },
} as const;

export async function GET(
  req: NextRequest,
  { params }: { params: { variant_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const variantId = params.variant_id;
  const format = (req.nextUrl.searchParams.get("format") ?? "youtube").toLowerCase();
  if (!(format in FORMAT_TO_DIMENSIONS)) {
    return NextResponse.json({ error: "format must be youtube|instagram|linkedin" }, { status: 400 });
  }

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: variantId, userId },
    include: {
      renders: true,
    },
  });
  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  const render = variant.renders.find((r) => r.format === format);
  if (!render) {
    return NextResponse.json({ error: `No ${format} render found for this variant` }, { status: 404 });
  }

  const url = await getDownloadUrl({ key: render.storageKey, expiresInSeconds: 60 * 60 });
  return NextResponse.json({
    variant_id: variant.id,
    variantId: variant.id,
    format,
    width: render.width,
    height: render.height,
    download_url: url,
    downloadUrl: url,
  });
}
