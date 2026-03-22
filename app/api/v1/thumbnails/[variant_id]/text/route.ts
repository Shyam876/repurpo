import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { downloadToFile, getObjectBuffer, uploadBuffer } from "@/lib/storage";
import { composeTrackCVariant } from "@/lib/thumbnail/render/trackc-composer";
import type { ThumbnailVariantType } from "@/lib/thumbnail/contracts/ThumbnailBrief";
import { parseThumbnailBriefHybrid } from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";
import type { ForegroundAsset, VariantSpec } from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";
import { buildPlacementMap } from "@/lib/thumbnail/hybrid/placement/build-placement-map";
import {
  compositeTextOnImage,
  pickTextColoursFromComposite,
  renderTextLayer,
} from "@/lib/thumbnail/hybrid/text/render-text-layer";
import { defaultVariantSpecs } from "@/lib/thumbnail/hybrid/variants/default-variant-specs";

export const runtime = "nodejs";
const MAX_HEADLINE_WORDS = 7;

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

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
  const headlineText =
    typeof (body as { headlineText?: unknown }).headlineText === "string"
      ? (body as { headlineText: string }).headlineText.trim()
      : null;
  const subText =
    typeof (body as { subText?: unknown }).subText === "string"
      ? (body as { subText: string }).subText.trim()
      : undefined;
  if (!headlineText) {
    return NextResponse.json({ error: "headlineText is required" }, { status: 400 });
  }
  if (countWords(headlineText) > MAX_HEADLINE_WORDS) {
    return NextResponse.json(
      { error: `headlineText must be <= ${MAX_HEADLINE_WORDS} words` },
      { status: 400 }
    );
  }

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: params.variant_id, userId },
    include: {
      brief: true,
      sourceFrame: true,
    },
  });
  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  if (variant.compositePostCoherenceKey && variant.brief.schemaVersion === "hybrid-v1" && variant.brief.foregroundAssets) {
    const briefRow = variant.brief;
    const variantSpecs =
      (briefRow.variantSpecs as VariantSpec[] | null | undefined) ?? defaultVariantSpecs();
    const hybrid = parseThumbnailBriefHybrid({
      schemaVersion: "hybrid-v1",
      headline_text: headlineText,
      sub_text: subText,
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
    const templateId = variant.textTemplateId ?? spec?.text_template_id ?? "minimal_clean";
    const postBuf = (await getObjectBuffer({ key: variant.compositePostCoherenceKey })).buffer;
    const textColours = await pickTextColoursFromComposite(
      postBuf,
      placement.text_zone,
      hybrid.dominant_palette_snapshot
    );
    const textPng = await renderTextLayer({
      headline: headlineText,
      sub_text: subText,
      text_zone: placement.text_zone,
      font_family: hybrid.font_family,
      font_weight: hybrid.font_weight ?? "bold",
      text_template: templateId,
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
        headlineTextOverride: headlineText,
        subTextOverride: subText ?? null,
        imageStorageKey: youtubeKey,
      },
    });
    const base = req.nextUrl.origin;
    return NextResponse.json({
      ok: true,
      variant_id: variant.id,
      updated_preview_url: `${base}/api/v1/thumbnails/${variant.id}/preview`,
    });
  }

  if (!variant.sourceFrame?.storagePath) {
    return NextResponse.json({ error: "Variant source frame unavailable for rerender" }, { status: 400 });
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-trackc-text-rerender-"));
  try {
    const sourcePath = path.join(tempDir, "source.png");
    await downloadToFile({ key: variant.sourceFrame.storagePath, destinationPath: sourcePath });

    const composed = await composeTrackCVariant({
      variantType: variant.variantType as ThumbnailVariantType,
      sourceImagePath: sourcePath,
      headlineText,
      subText,
      archetype: variant.brief.archetype,
      colourTemperature: (variant.brief.colourTemperature as "warm" | "neutral" | "cool" | undefined) ?? undefined,
      contrastLevel: (variant.brief.contrastLevel as "low" | "medium" | "high" | undefined) ?? undefined,
      fontFamily: variant.brief.fontFamily ?? undefined,
      fontWeight: variant.fontWeightOverride ?? variant.brief.fontWeight ?? undefined,
      textSizeRatio: variant.textSizeRatioOverride ?? variant.brief.textSizeRatio ?? undefined,
      backgroundTreatment:
        variant.backgroundTreatment === "solid" || variant.backgroundTreatment === "blur"
          ? variant.backgroundTreatment
          : undefined,
      renderTextColour:
        variant.renderTextColour === "white" || variant.renderTextColour === "black"
          ? variant.renderTextColour
          : undefined,
      sourceFrameId: variant.sourceFrameId,
    });

    const projectId = variant.brief.sourceProjectId ?? "unknown";
    const youtubeKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_youtube.png`;
    const instagramKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_instagram.png`;
    const linkedinKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_linkedin.png`;

    await uploadBuffer({ key: youtubeKey, body: composed.outputs.youtube, contentType: "image/png" });
    await uploadBuffer({ key: instagramKey, body: composed.outputs.instagram, contentType: "image/png" });
    await uploadBuffer({ key: linkedinKey, body: composed.outputs.linkedin, contentType: "image/png" });

    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "youtube" } },
      create: { variantId: variant.id, format: "youtube", width: 1280, height: 720, storageKey: youtubeKey },
      update: { storageKey: youtubeKey, width: 1280, height: 720 },
    });
    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "instagram" } },
      create: { variantId: variant.id, format: "instagram", width: 1080, height: 1080, storageKey: instagramKey },
      update: { storageKey: instagramKey, width: 1080, height: 1080 },
    });
    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "linkedin" } },
      create: { variantId: variant.id, format: "linkedin", width: 1200, height: 628, storageKey: linkedinKey },
      update: { storageKey: linkedinKey, width: 1200, height: 628 },
    });

    await prisma.$transaction([
      prisma.thumbnailVariant.update({
        where: { id: variant.id },
        data: {
          imageStorageKey: youtubeKey,
          imageContrastRatio: composed.contrastRatio,
          renderTextColour: composed.renderTextColour,
          backgroundTreatment: composed.backgroundTreatment,
          templateId: composed.templateId,
          templateVersion: composed.templateVersion,
          lutId: composed.lutId,
          lutIntensity: composed.lutIntensity,
          manifestHash: composed.manifestHash,
          renderMetadata: composed.manifest as unknown as object,
          extensionUsed: composed.extensionUsed,
          extensionQuality: composed.extensionQuality,
          headlineTextOverride: headlineText,
          subTextOverride: subText ?? null,
        },
      }),
    ]);

    return NextResponse.json({ ok: true });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
