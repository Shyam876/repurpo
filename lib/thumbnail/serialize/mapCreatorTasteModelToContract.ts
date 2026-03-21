import type { CreatorTasteModel as CreatorTasteModelContract } from "../contracts/CreatorTasteModel";
import {
  CreatorTasteModelSchema,
  CREATOR_TASTE_MODEL_SCHEMA_VERSION,
} from "../contracts/CreatorTasteModel";

import type { CreatorTasteModel } from "@prisma/client";

export function mapCreatorTasteModelToContract(tm: CreatorTasteModel): CreatorTasteModelContract {
  // Prisma -> contract uses snake_case for learned fields.
  const contractCandidate = {
    schemaVersion: tm.schemaVersion ?? CREATOR_TASTE_MODEL_SCHEMA_VERSION,
    archetype: tm.archetype,
    archetype_confidence: tm.archetypeConfidence,

    face_prominence: tm.faceProminence ?? undefined,
    text_size_ratio: tm.textSizeRatio ?? undefined,
    colour_temperature: tm.colourTemperature ?? undefined,
    contrast_level: tm.contrastLevel ?? undefined,
    font_weight: tm.fontWeight ?? undefined,
    font_family: tm.fontFamily ?? undefined,

    dominant_palette: tm.dominantPalette?.length ? tm.dominantPalette : undefined,
    sample_count: tm.sampleCount ?? undefined,
    last_updated: tm.lastUpdated ?? undefined,

    source: tm.source ?? undefined,
  };

  return CreatorTasteModelSchema.parse(contractCandidate);
}

