import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { aggregateCreatorTasteModelFromChannelScrape } from "@/lib/thumbnail/aggregate/aggregate-creator-taste-model-from-channel-scrape";
import { CREATOR_THUMBNAIL_STYLE_ANALYSIS_SCHEMA_VERSION } from "@/lib/thumbnail/contracts/CreatorThumbnailStyleAnalysis";
import type { ThumbnailArchetype, ThumbnailEmotionTarget } from "@/lib/thumbnail/contracts/ThumbnailBrief";

/**
 * Clears selection-derived learning history and rebuilds taste from stored channel scrape analyses.
 * If no analyses exist, removes the taste model row.
 */
export async function resetTasteModelToChannelBaseline(userId: string): Promise<void> {
  const analysisVersion = CREATOR_THUMBNAIL_STYLE_ANALYSIS_SCHEMA_VERSION;

  await prisma.creatorTasteModelUpdateHistory.deleteMany({ where: { userId } });

  const refs = await prisma.creatorReferenceThumbnail.findMany({
    where: { userId },
    orderBy: { downloadedAt: "desc" },
    take: 20,
    select: { videoId: true, hasCustomThumbnail: true },
  });

  const scrapeVideoIds = refs.map((r) => r.videoId);
  const referenceThumbsByVideoId: Record<string, { hasCustomThumbnail: boolean }> = {};
  for (const r of refs) {
    referenceThumbsByVideoId[r.videoId] = { hasCustomThumbnail: r.hasCustomThumbnail };
  }

  const analyses = await prisma.creatorThumbnailStyleAnalysis.findMany({
    where: { userId, videoId: { in: scrapeVideoIds }, analysisSchemaVersion: analysisVersion },
    select: {
      videoId: true,
      archetype: true,
      faceProminence: true,
      textSizeRatio: true,
      colourTemperature: true,
      contrastLevel: true,
      fontWeight: true,
      emotion: true,
      dominantColors: true,
    },
  });

  const styleAnalysesByVideoId: Record<
    string,
    {
      archetype: ThumbnailArchetype;
      face_prominence: number;
      text_size_ratio: number;
      colour_temperature: string;
      contrast_level: string;
      font_weight: string;
      emotion: ThumbnailEmotionTarget;
      dominant_colors: string[];
    }
  > = {};

  for (const a of analyses) {
    styleAnalysesByVideoId[a.videoId] = {
      archetype: a.archetype as ThumbnailArchetype,
      face_prominence: a.faceProminence,
      text_size_ratio: a.textSizeRatio,
      colour_temperature: a.colourTemperature,
      contrast_level: a.contrastLevel,
      font_weight: a.fontWeight,
      emotion: a.emotion as ThumbnailEmotionTarget,
      dominant_colors: a.dominantColors,
    };
  }

  const tasteModel = aggregateCreatorTasteModelFromChannelScrape({
    userId,
    analysisSchemaVersion: analysisVersion,
    recencyOrderedVideoIds: scrapeVideoIds,
    referenceThumbsByVideoId,
    styleAnalysesByVideoId,
  });

  const sampleCount = analyses.length;
  if (sampleCount === 0) {
    await prisma.creatorTasteModel.deleteMany({ where: { userId } });
    return;
  }

  const baselineParams = {
    scrape_baseline_archetype: tasteModel.archetype,
    scrape_baseline_at: new Date().toISOString(),
  };

  await prisma.creatorTasteModel.upsert({
    where: { userId },
    create: {
      userId,
      archetype: tasteModel.archetype as ThumbnailArchetype,
      archetypeConfidence: tasteModel.archetype_confidence,
      faceProminence: tasteModel.face_prominence ?? null,
      textSizeRatio: tasteModel.text_size_ratio ?? null,
      colourTemperature: tasteModel.colour_temperature ?? null,
      contrastLevel: tasteModel.contrast_level ?? null,
      fontWeight: tasteModel.font_weight ?? null,
      fontFamily: null,
      dominantPalette: tasteModel.dominant_palette ?? [],
      sampleCount: tasteModel.sample_count ?? sampleCount,
      source: "channel_scrape",
      archetypeLocked: false,
      archetypeLockedAt: null,
      oscillationGuard: false,
      selectionCount: 0,
      parameters: baselineParams,
    },
    update: {
      archetype: tasteModel.archetype as ThumbnailArchetype,
      archetypeConfidence: tasteModel.archetype_confidence,
      faceProminence: tasteModel.face_prominence ?? null,
      textSizeRatio: tasteModel.text_size_ratio ?? null,
      colourTemperature: tasteModel.colour_temperature ?? null,
      contrastLevel: tasteModel.contrast_level ?? null,
      fontWeight: tasteModel.font_weight ?? null,
      fontFamily: null,
      dominantPalette: tasteModel.dominant_palette ?? [],
      sampleCount: tasteModel.sample_count ?? sampleCount,
      source: "channel_scrape",
      archetypeLocked: false,
      archetypeLockedAt: null,
      oscillationGuard: false,
      selectionCount: 0,
      templateAffinity: Prisma.JsonNull,
      textTemplateAffinity: Prisma.JsonNull,
      parameters: baselineParams,
    },
  });
}
