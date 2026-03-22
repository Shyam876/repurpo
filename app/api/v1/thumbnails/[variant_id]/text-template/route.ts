import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getObjectBuffer, uploadBuffer } from "@/lib/storage";
import { buildPlacementMap } from "@/lib/thumbnail/hybrid/placement/build-placement-map";
import {
  compositeTextOnImage,
  pickTextColoursFromComposite,
  renderTextLayer,
} from "@/lib/thumbnail/hybrid/text/render-text-layer";
import { parseThumbnailBriefHybrid } from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";
import type { ForegroundAsset, VariantSpec } from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";
import { defaultVariantSpecs } from "@/lib/thumbnail/hybrid/variants/default-variant-specs";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  { params }: { params: { variant_id: string } }
) {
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
  const textTemplateId =
    typeof (body as { text_template_id?: unknown }).text_template_id === "string"
      ? (body as { text_template_id: string }).text_template_id.trim()
      : null;
  if (!textTemplateId) {
    return NextResponse.json({ error: "text_template_id is required" }, { status: 400 });
  }

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: params.variant_id, userId },
    include: { brief: true },
  });
  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });
  if (!variant.compositePostCoherenceKey) {
    return NextResponse.json({ error: "Hybrid composite not available for this variant" }, { status: 400 });
  }

  const briefRow = variant.brief;
  if (briefRow.schemaVersion !== "hybrid-v1" || !briefRow.foregroundAssets) {
    return NextResponse.json({ error: "Not a hybrid brief" }, { status: 400 });
  }

  const variantSpecs =
    (briefRow.variantSpecs as VariantSpec[] | null | undefined) ?? defaultVariantSpecs();
  const hybrid = parseThumbnailBriefHybrid({
    schemaVersion: "hybrid-v1",
    headline_text: briefRow.headlineText,
    sub_text: briefRow.subText ?? undefined,
    emotion_target: briefRow.emotionTarget,
    archetype: briefRow.archetype,
    face_prominence: briefRow.faceProminence ?? undefined,
    text_size_ratio: briefRow.textSizeRatio ?? undefined,
    colour_temperature: briefRow.colourTemperature ?? undefined,
    contrast_level: briefRow.contrastLevel ?? undefined,
    font_family: briefRow.fontFamily ?? "Montserrat",
    font_weight: (briefRow.fontWeight as "regular" | "bold" | "black") ?? "bold",
    topic_tags: briefRow.topicTags,
    foreground_assets: briefRow.foregroundAssets as ForegroundAsset[],
    dominant_palette_snapshot: briefRow.dominantPaletteSnapshot ?? [],
    variant_specs: variantSpecs,
  });

  const placement =
    (briefRow.placementMap as unknown as import("@/lib/thumbnail/contracts/ThumbnailBriefHybrid").PlacementMap | null) ??
    buildPlacementMap({
      archetype: hybrid.archetype,
      foreground_assets: hybrid.foreground_assets,
      text_size_ratio: hybrid.text_size_ratio ?? 0.6,
      face_prominence: hybrid.face_prominence ?? 0.5,
    });

  const spec = hybrid.variant_specs.find((s) => s.variant_type === variant.variantType);
  if (!spec) return NextResponse.json({ error: "Variant spec missing" }, { status: 500 });

  try {
    const postBuf = (await getObjectBuffer({ key: variant.compositePostCoherenceKey })).buffer;
    const textColours = await pickTextColoursFromComposite(postBuf, placement.text_zone, hybrid.dominant_palette_snapshot);
    const textPng = await renderTextLayer({
      headline: hybrid.headline_text,
      sub_text: hybrid.sub_text,
      text_zone: placement.text_zone,
      font_family: hybrid.font_family,
      font_weight: hybrid.font_weight ?? "bold",
      text_template: textTemplateId,
      canvas_width: 1280,
      canvas_height: 720,
      text_colours: textColours,
    });
    const finalJpeg = await compositeTextOnImage({ baseBuffer: postBuf, textLayerBuffer: textPng });
    const projectId = briefRow.sourceProjectId ?? "unknown";
    const youtubeKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_youtube.jpg`;
    await uploadBuffer({ key: youtubeKey, body: finalJpeg, contentType: "image/jpeg" });

    await prisma.thumbnailVariant.update({
      where: { id: variant.id },
      data: {
        textTemplateId: textTemplateId,
        templateId: textTemplateId,
        imageStorageKey: youtubeKey,
      },
    });

    const base = req.nextUrl.origin;
    return NextResponse.json({
      variant_id: variant.id,
      updated_preview_url: `${base}/api/v1/thumbnails/${variant.id}/preview`,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
