import { randomInt } from "crypto";

import sharp from "sharp";
import type { ThumbnailJobStatus } from "@prisma/client";

import { prisma } from "../../../db";
import { getObjectBuffer, uploadBuffer } from "../../../storage";
import type { ThumbnailVariantType } from "../../contracts/ThumbnailBrief";
import {
  THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION,
  parseThumbnailBriefHybrid,
  type ForegroundAsset,
  type ThumbnailBriefHybrid,
  type VariantSpec,
} from "../../contracts/ThumbnailBriefHybrid";
import { ensureValidSegmentationForBrief } from "../segmentation/ensure-segmentation";
import { SegmentationError } from "../segmentation/segmentation-errors";
import { validateStoredSubjectLayer } from "../segmentation/validate-subject-crop";
import { buildPlacementMap } from "../placement/build-placement-map";
import { generateBackgroundForVariant, defaultTemplateKeyForVariant } from "../background/generate-background";
import { compositePreCoherence } from "../composite/composite-pre-coherence";
import { buildMaskedCompositeForCoherence } from "../coherence/mask-subjects";
import { runFluxImg2ImgCoherence } from "../coherence/run-coherence";
import { blendCoherenceWithOriginalSubjects } from "../coherence/blend-subject-back";
import {
  compositeTextOnImage,
  pickTextColoursFromComposite,
  renderTextLayer,
} from "../text/render-text-layer";
import { variantCompositePreKey, variantCompositePostKey, variantTextLayerKey } from "../paths";
import { defaultVariantSpecs } from "../variants/default-variant-specs";

const FORMATS: Array<{ format: string; width: number; height: number }> = [
  { format: "youtube", width: 1280, height: 720 },
  { format: "instagram", width: 1080, height: 1080 },
  { format: "linkedin", width: 1200, height: 628 },
];

function mapRowToHybrid(brief: {
  id: string;
  headlineText: string;
  subText: string | null;
  emotionTarget: string;
  archetype: string;
  faceProminence: number | null;
  textSizeRatio: number | null;
  colourTemperature: string | null;
  contrastLevel: string | null;
  fontFamily: string | null;
  fontWeight: string | null;
  topicTags: string[];
  foregroundAssets: unknown;
  dominantPaletteSnapshot: string[];
  variantSpecs: unknown;
}): ThumbnailBriefHybrid {
  const foreground_assets =
    (brief.foregroundAssets as ForegroundAsset[] | null | undefined) ?? [];
  if (foreground_assets.length === 0) {
    throw new Error("Hybrid brief missing foreground_assets");
  }
  const variant_specs = (brief.variantSpecs as VariantSpec[] | null | undefined) ?? defaultVariantSpecs();
  return parseThumbnailBriefHybrid({
    schemaVersion: THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION,
    brief_id: brief.id,
    headline_text: brief.headlineText,
    sub_text: brief.subText ?? undefined,
    emotion_target: brief.emotionTarget as ThumbnailBriefHybrid["emotion_target"],
    archetype: brief.archetype as ThumbnailBriefHybrid["archetype"],
    face_prominence: brief.faceProminence ?? undefined,
    text_size_ratio: brief.textSizeRatio ?? undefined,
    colour_temperature: brief.colourTemperature as ThumbnailBriefHybrid["colour_temperature"] | undefined,
    contrast_level: brief.contrastLevel as ThumbnailBriefHybrid["contrast_level"] | undefined,
    font_family: brief.fontFamily ?? "Montserrat",
    font_weight: (brief.fontWeight as "regular" | "bold" | "black") ?? "bold",
    topic_tags: brief.topicTags,
    foreground_assets,
    dominant_palette_snapshot: brief.dominantPaletteSnapshot ?? [],
    variant_specs,
  });
}

async function setJob(
  thumbnailJobId: string,
  data: {
    status?: ThumbnailJobStatus;
    progress?: number | null;
    currentStage?: string | null;
    fallbackUsed?: string | null;
    error?: string | null;
  }
): Promise<void> {
  await prisma.thumbnailGenerationJob.update({
    where: { id: thumbnailJobId },
    data: {
      status: data.status,
      ...(data.progress !== undefined ? { progress: data.progress } : {}),
      currentStage: data.currentStage,
      fallbackUsed: data.fallbackUsed,
      error: data.error ?? undefined,
      hybridPipelineVersion: "hybrid-v1",
    },
  });
}

export async function runHybridPipelineForBrief(options: {
  thumbnailJobId: string;
  briefId: string;
  userId: string;
  projectId: string;
}): Promise<void> {
  const { thumbnailJobId, briefId, userId, projectId } = options;

  const fallbackCodes: string[] = [];
  let fallbackUsed: string | null = null;
  const onFallback = (code: string) => {
    if (!fallbackCodes.includes(code)) fallbackCodes.push(code);
    fallbackUsed = fallbackCodes.join(",");
  };

  try {
    await runHybridPipelineBody({
      thumbnailJobId,
      briefId,
      userId,
      projectId,
      onFallback,
      getFallbackUsed: () => fallbackUsed,
    });
  } catch (e) {
    const msg =
      e instanceof SegmentationError
        ? `Segmentation failed (${e.code}): ${e.message}`
        : e instanceof Error
          ? e.message
          : String(e);
    await setJob(thumbnailJobId, {
      status: "failed",
      progress: null,
      currentStage: "failed",
      fallbackUsed,
      error: msg.slice(0, 2000),
    });
    throw e;
  }
}

async function runHybridPipelineBody(options: {
  thumbnailJobId: string;
  briefId: string;
  userId: string;
  projectId: string;
  onFallback: (code: string) => void;
  getFallbackUsed: () => string | null;
}): Promise<void> {
  const { thumbnailJobId, briefId, userId, projectId, onFallback } = options;

  const briefRow = await prisma.thumbnailBrief.findUnique({
    where: { id: briefId },
    include: { variants: true },
  });
  if (!briefRow) throw new Error(`Brief not found: ${briefId}`);
  const hybrid = mapRowToHybrid(briefRow);

  await setJob(thumbnailJobId, { status: "composing", progress: 5, currentStage: "segmenting" });

  await ensureValidSegmentationForBrief({
    briefId,
    assets: hybrid.foreground_assets.map((a) => ({
      asset_id: a.asset_id,
      asset_type: a.asset_type,
      storage_path: a.storage_path,
    })),
    onFallback,
  });

  await setJob(thumbnailJobId, { progress: 20, currentStage: "generating_background" });

  const placement = buildPlacementMap({
    archetype: hybrid.archetype,
    foreground_assets: hybrid.foreground_assets,
    text_size_ratio: hybrid.text_size_ratio ?? 0.6,
    face_prominence: hybrid.face_prominence ?? 0.5,
  });

  if (placement.subject_zones.length === 0) {
    throw new Error("Hybrid placement has no subject zones; cannot composite");
  }

  await prisma.thumbnailBrief.update({
    where: { id: briefId },
    data: { placementMap: placement as unknown as object },
  });

  const segRows = await prisma.thumbnailSegmentationResult.findMany({ where: { briefId } });
  const segByAsset = new Map(segRows.map((s) => [s.assetId, s]));

  for (const a of hybrid.foreground_assets) {
    if (!segByAsset.has(a.asset_id)) {
      throw new Error(`Missing segmentation result for foreground asset ${a.asset_id}`);
    }
  }

  for (const variant of briefRow.variants) {
    const spec = hybrid.variant_specs.find((v) => v.variant_type === variant.variantType);
    if (!spec) throw new Error(`Missing variant spec for ${variant.variantType}`);
    const fluxSeed = variant.fluxSeed ?? randomInt(1, 2 ** 31 - 1);
    if (!variant.fluxSeed) {
      await prisma.thumbnailVariant.update({ where: { id: variant.id }, data: { fluxSeed } });
    }

    const templateKey = defaultTemplateKeyForVariant(hybrid, spec);
    const bg = await generateBackgroundForVariant({
      briefId,
      brief: hybrid,
      variantSpec: spec,
      templateKey,
      fluxSeed,
      onFallback,
    });
    await prisma.thumbnailVariant.update({
      where: { id: variant.id },
      data: { backgroundStorageKey: bg.storageKey, backgroundTemplateKey: templateKey },
    });

    const bgBuf = (await getObjectBuffer({ key: bg.storageKey })).buffer;
    const subjects: Array<{ maskedPngBuffer: Buffer; zone: (typeof placement.subject_zones)[number] }> = [];
    for (const z of placement.subject_zones) {
      const seg = segByAsset.get(z.asset_id);
      if (!seg) {
        throw new Error(`Missing segmentation for subject zone asset ${z.asset_id}`);
      }
      const masked = (await getObjectBuffer({ key: seg.maskedPngStorageKey })).buffer;
      const v = await validateStoredSubjectLayer(masked, seg.subjectPipeline);
      if (!v.ok) {
        throw new Error(
          `Subject layer failed validation before composite (${v.code}) for asset ${z.asset_id}`
        );
      }
      subjects.push({ maskedPngBuffer: masked, zone: z });
    }
    if (placement.subject_zones.length > 0 && subjects.length !== placement.subject_zones.length) {
      throw new Error("Subject/compositor mismatch: not all zones have masked PNGs");
    }

    const pre = await compositePreCoherence({
      backgroundBuffer: bgBuf,
      subjects,
      enhancement_templates: spec.enhancement_templates,
      fluxSeed,
    });

    const preKey = variantCompositePreKey(briefId, variant.variantType);
    await uploadBuffer({ key: preKey, body: pre, contentType: "image/png" });
    await prisma.thumbnailVariant.update({
      where: { id: variant.id },
      data: { compositePreCoherenceKey: preKey },
    });

    await setJob(thumbnailJobId, { progress: 55, currentStage: "coherence_pass" });

    let postBuf: Buffer;
    try {
      const maskedForCoh = await buildMaskedCompositeForCoherence(pre, placement.subject_zones);
      const coh = await runFluxImg2ImgCoherence({
        maskedBuffer: maskedForCoh,
        fluxSeed,
        brief: hybrid,
        thumbnailJobId,
        variantType: variant.variantType,
      });
      postBuf = await blendCoherenceWithOriginalSubjects({
        coherenceBuffer: coh,
        originalPreBuffer: pre,
        subjectZones: placement.subject_zones,
      });
    } catch {
      onFallback("coherence_skip");
      postBuf = pre;
    }

    const postKey = variantCompositePostKey(briefId, variant.variantType);
    await uploadBuffer({ key: postKey, body: postBuf, contentType: "image/png" });
    await prisma.thumbnailVariant.update({
      where: { id: variant.id },
      data: { compositePostCoherenceKey: postKey },
    });

    await setJob(thumbnailJobId, { progress: 75, currentStage: "rendering_text" });

    const textColours = await pickTextColoursFromComposite(postBuf, placement.text_zone, hybrid.dominant_palette_snapshot);
    const textPng = await renderTextLayer({
      headline: hybrid.headline_text,
      sub_text: hybrid.sub_text,
      text_zone: placement.text_zone,
      font_family: hybrid.font_family,
      font_weight: hybrid.font_weight ?? "bold",
      text_template: spec.text_template_id,
      canvas_width: 1280,
      canvas_height: 720,
      text_colours: textColours,
    });
    const textKey = variantTextLayerKey(briefId, variant.variantType);
    await uploadBuffer({ key: textKey, body: textPng, contentType: "image/png" });

    const finalJpeg = await compositeTextOnImage({ baseBuffer: postBuf, textLayerBuffer: textPng });
    const youtubeKey = `creator/${userId}/video/${projectId}/thumb_phase3/${briefId}/variant_${variant.variantType}_youtube.jpg`;
    await uploadBuffer({ key: youtubeKey, body: finalJpeg, contentType: "image/jpeg" });

    await prisma.thumbnailVariant.update({
      where: { id: variant.id },
      data: {
        textLayerStorageKey: textKey,
        imageStorageKey: youtubeKey,
        textTemplateId: spec.text_template_id,
        templateId: spec.text_template_id,
      },
    });

    for (const f of FORMATS) {
      const resized = await sharp(finalJpeg)
        .resize(f.width, f.height, { fit: "cover", position: "centre" })
        .jpeg({ quality: 92 })
        .toBuffer();
      const fmtKey = `creator/${userId}/video/${projectId}/thumb_phase3/${briefId}/variant_${variant.variantType}_${f.format}.jpg`;
      await uploadBuffer({ key: fmtKey, body: resized, contentType: "image/jpeg" });
      await prisma.thumbnailVariantRender.upsert({
        where: { variantId_format: { variantId: variant.id, format: f.format } },
        create: { variantId: variant.id, format: f.format, width: f.width, height: f.height, storageKey: fmtKey },
        update: { storageKey: fmtKey, width: f.width, height: f.height },
      });
    }
  }

  await setJob(thumbnailJobId, {
    status: "complete",
    progress: 100,
    currentStage: "complete",
    fallbackUsed: options.getFallbackUsed(),
    error: null,
  });
}

export async function loadBriefHybridOrThrow(briefId: string): Promise<ThumbnailBriefHybrid> {
  const row = await prisma.thumbnailBrief.findUniqueOrThrow({ where: { id: briefId } });
  return mapRowToHybrid(row);
}
