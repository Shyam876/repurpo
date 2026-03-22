import { z } from "zod";

import {
  THUMBNAIL_ARCHETYPES,
} from "./ThumbnailBrief";

export const CREATOR_TASTE_MODEL_SCHEMA_VERSION = "creator-taste-model-v1";

/**
 * Taste model contract (used by Track A aggregation and later selection/learning).
 * Phase 0 only requires persistence + runtime validation at boundaries.
 */
export const CreatorTasteModelSchema = z
  .object({
    schemaVersion: z.literal(CREATOR_TASTE_MODEL_SCHEMA_VERSION),

    archetype: z.enum(THUMBNAIL_ARCHETYPES),
    archetype_confidence: z.number().min(0).max(1),

    // Weighted mean style params (all optional in Phase 0).
    face_prominence: z.number().min(0).max(1).optional(),
    text_size_ratio: z.number().min(0.5).max(1.5).optional(),
    colour_temperature: z.string().trim().optional(),
    contrast_level: z.string().trim().optional(),
    font_weight: z.string().trim().optional(),
    font_family: z.string().trim().optional(),

    dominant_palette: z.array(z.string().regex(/^#([0-9a-fA-F]{6})$/)).max(5).optional(),

    sample_count: z.number().int().min(0).optional(),
    last_updated: z.coerce.date().optional(),

    // channel_scrape | user_selection | explicit_pref
    source: z.string().trim().optional(),

    /** Learning loop: locked after 3 consecutive same-archetype selections. */
    archetype_locked: z.boolean().optional(),

    /** Selection learning paused (e.g. oscillation across many archetypes). */
    learning_paused: z.boolean().optional(),

    /** Dimensions pinned via PATCH / creator UI — selection learning skips these fields only. */
    explicit_dimensions: z
      .array(
        z.enum([
          "archetype",
          "face_prominence",
          "text_size_ratio",
          "colour_temperature",
          "contrast_level",
          "font_weight",
          "font_family",
        ])
      )
      .optional(),

    /** Hybrid pipeline: affinity maps (optional until DB columns fully wired). */
    template_affinity: z.record(z.number()).optional(),
    text_template_affinity: z.record(z.number()).optional(),
    pinned_dimensions: z.array(z.string()).optional(),
    selection_count: z.number().int().optional(),
    oscillation_guard: z.boolean().optional(),
  })
  .strict();

export type CreatorTasteModel = z.infer<typeof CreatorTasteModelSchema>;

export function parseCreatorTasteModel(input: unknown): CreatorTasteModel {
  return CreatorTasteModelSchema.parse(input);
}

export function safeParseCreatorTasteModel(input: unknown) {
  return CreatorTasteModelSchema.safeParse(input);
}

