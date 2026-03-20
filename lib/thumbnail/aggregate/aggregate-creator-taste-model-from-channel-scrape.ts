import type { ThumbnailArchetype, ThumbnailEmotionTarget } from "../contracts/ThumbnailBrief";
import {
  CREATOR_TASTE_MODEL_SCHEMA_VERSION,
  type CreatorTasteModel,
} from "../contracts/CreatorTasteModel";
import { hexToRgb, quantizeRgbTo16Levels } from "./color-quantization";

export const DEFAULT_NO_CUSTOM_THUMBNAILS_WEIGHT_MULTIPLIER = 0.6;

export type AggregationInput = {
  userId: string;
  analysisSchemaVersion: string;

  // Newest -> oldest, based on YouTube ordering.
  recencyOrderedVideoIds: string[];

  // Scraped reference thumbs for the same videoId set.
  referenceThumbsByVideoId: Record<string, { hasCustomThumbnail: boolean }>;

  // Only entries that were successfully analyzed.
  styleAnalysesByVideoId: Record<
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
  >;
};

function pickWeightedMode<T extends string>(items: Record<string, number>): T {
  const entries = Object.entries(items) as Array<[T, number]>;
  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return String(a[0]).localeCompare(String(b[0]));
  });
  return entries[0]![0]!;
}

export function aggregateCreatorTasteModelFromChannelScrape(input: AggregationInput): CreatorTasteModel {
  const { recencyOrderedVideoIds, referenceThumbsByVideoId, styleAnalysesByVideoId } = input;

  const analyzedOrdered = recencyOrderedVideoIds.filter((id) => styleAnalysesByVideoId[id] != null);
  const n = analyzedOrdered.length;

  // Option A recency weighting
  const recentCount = Math.ceil(n / 2);

  // Checklist semantics: the multiplier is for channels with no custom thumbnails,
  // i.e. based on the scraped reference set, not only on successfully analyzed ones.
  const scrapeVideoIds = Object.keys(referenceThumbsByVideoId);
  const channelHasAnyCustom = scrapeVideoIds.some((id) => referenceThumbsByVideoId[id]?.hasCustomThumbnail);
  const weightMultiplier = channelHasAnyCustom ? 1.0 : DEFAULT_NO_CUSTOM_THUMBNAILS_WEIGHT_MULTIPLIER;

  if (n === 0) {
    return {
      schemaVersion: CREATOR_TASTE_MODEL_SCHEMA_VERSION,
      archetype: "text_dominant",
      archetype_confidence: 0,
      dominant_palette: [],
      sample_count: 0,
      last_updated: new Date(),
      source: "channel_scrape",
    };
  }

  let totalWeight = 0;
  let totalBaseWeight = 0;
  const archetypeWeights: Record<string, number> = {};
  const archetypeBaseWeights: Record<string, number> = {};

  let faceSum = 0;
  let textSizeSum = 0;

  const colourTempWeights: Record<string, number> = {};
  const contrastWeights: Record<string, number> = {};
  const fontWeightWeights: Record<string, number> = {};

  // Palette scoring
  const bucketWeightTotals: Record<string, number> = {};
  const bucketSourceWeights: Record<string, Record<string, number>> = {};

  for (let i = 0; i < analyzedOrdered.length; i++) {
    const videoId = analyzedOrdered[i]!;
    const analysis = styleAnalysesByVideoId[videoId]!;
    const baseRecencyWeight = i < recentCount ? 1.5 : 1.0;
    // Apply the down-weight multiplier at channel level (whole channel) per checklist.
    const wBase = baseRecencyWeight;
    const w = wBase * weightMultiplier;

    totalWeight += w;
    totalBaseWeight += wBase;

    archetypeWeights[analysis.archetype] = (archetypeWeights[analysis.archetype] ?? 0) + w;
    archetypeBaseWeights[analysis.archetype] =
      (archetypeBaseWeights[analysis.archetype] ?? 0) + wBase;
    faceSum += w * analysis.face_prominence;
    textSizeSum += w * analysis.text_size_ratio;

    colourTempWeights[analysis.colour_temperature] = (colourTempWeights[analysis.colour_temperature] ?? 0) + w;
    contrastWeights[analysis.contrast_level] = (contrastWeights[analysis.contrast_level] ?? 0) + w;
    fontWeightWeights[analysis.font_weight] = (fontWeightWeights[analysis.font_weight] ?? 0) + w;

    for (const originalHex of analysis.dominant_colors) {
      const canonicalHex = originalHex.trim().toUpperCase();
      const rgb = hexToRgb(canonicalHex);
      const { hex: bucketHex } = quantizeRgbTo16Levels(rgb, 16);

      bucketWeightTotals[bucketHex] = (bucketWeightTotals[bucketHex] ?? 0) + w;

      if (!bucketSourceWeights[bucketHex]) bucketSourceWeights[bucketHex] = {};
      const bucketMap = bucketSourceWeights[bucketHex]!;
      bucketMap[canonicalHex] = (bucketMap[canonicalHex] ?? 0) + w;
    }
  }

  const archetype = pickWeightedMode<ThumbnailArchetype>(archetypeWeights);
  const baseConf =
    totalBaseWeight > 0 ? (archetypeBaseWeights[archetype] ?? 0) / totalBaseWeight : 0;
  // Down-weight should reduce effective confidence even when using a single channel scrape.
  const archetype_confidence = Math.min(1, Math.max(0, baseConf * weightMultiplier));

  const dominantBuckets = Object.entries(bucketWeightTotals)
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    })
    .slice(0, 5)
    .map((e) => e[0]!);

  const dominant_palette = dominantBuckets.map((bucketHex) => {
    const sources = bucketSourceWeights[bucketHex] ?? {};
    const sourceEntries = Object.entries(sources) as Array<[string, number]>;
    if (sourceEntries.length === 0) return bucketHex;
    sourceEntries.sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
    return sourceEntries[0]![0]!;
  });

  const face_prominence = faceSum / totalWeight;
  const text_size_ratio = textSizeSum / totalWeight;

  return {
    schemaVersion: CREATOR_TASTE_MODEL_SCHEMA_VERSION,
    archetype,
    archetype_confidence,
    face_prominence,
    text_size_ratio,
    colour_temperature: pickWeightedMode(colourTempWeights),
    contrast_level: pickWeightedMode(contrastWeights),
    font_weight: pickWeightedMode(fontWeightWeights),
    dominant_palette: dominant_palette,
    // When the whole scrape has no custom thumbnails, reduce effective sample size
    // to reflect the checklist's down-weight multiplier semantics.
    sample_count: Math.round(n * weightMultiplier),
    last_updated: new Date(),
    source: "channel_scrape",
  };
}

