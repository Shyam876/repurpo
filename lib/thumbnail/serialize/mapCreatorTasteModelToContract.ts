import type { CreatorTasteModel as CreatorTasteModelContract } from "../contracts/CreatorTasteModel";
import { getExplicitDimensions } from "../taste/explicitDimensions";

function tasteParamsRecord(tm: { parameters?: unknown }): Record<string, unknown> {
  const p = tm.parameters;
  return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
}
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

    archetype_locked: tm.archetypeLocked ? true : undefined,

    learning_paused: tasteParamsRecord(tm).learning_paused === true ? true : undefined,

    explicit_dimensions: (() => {
      const d = getExplicitDimensions(tm.parameters);
      return d.length > 0 ? d : undefined;
    })(),

    template_affinity: (tm.templateAffinity as Record<string, number> | null | undefined) ?? undefined,
    text_template_affinity: (tm.textTemplateAffinity as Record<string, number> | null | undefined) ?? undefined,
    pinned_dimensions: tm.pinnedDimensions?.length ? [...tm.pinnedDimensions] : undefined,
    selection_count: tm.selectionCount ?? undefined,
    oscillation_guard: tm.oscillationGuard ? true : undefined,
  };

  return CreatorTasteModelSchema.parse(contractCandidate);
}

