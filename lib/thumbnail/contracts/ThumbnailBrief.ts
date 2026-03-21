import { z } from "zod";

export const THUMBNAIL_VARIANT_TYPES = ["safe", "bold", "curiosity_gap", "minimal"] as const;
export type ThumbnailVariantType = (typeof THUMBNAIL_VARIANT_TYPES)[number];

export const THUMBNAIL_EMOTION_TARGETS = ["curiosity", "shock", "warmth", "hype", "authority"] as const;
export type ThumbnailEmotionTarget = (typeof THUMBNAIL_EMOTION_TARGETS)[number];
export const THUMBNAIL_COLOUR_TEMPERATURES = ["warm", "neutral", "cool"] as const;
export type ThumbnailColourTemperature = (typeof THUMBNAIL_COLOUR_TEMPERATURES)[number];
export const THUMBNAIL_CONTRAST_LEVELS = ["low", "medium", "high"] as const;
export type ThumbnailContrastLevel = (typeof THUMBNAIL_CONTRAST_LEVELS)[number];
export const THUMBNAIL_FONT_WEIGHTS = ["regular", "bold", "black"] as const;
export type ThumbnailFontWeight = (typeof THUMBNAIL_FONT_WEIGHTS)[number];

/**
 * Launch archetype set defined by docs/thumbnails/build_plan_full.md (Phase 3 template list).
 */
export const THUMBNAIL_ARCHETYPES = [
  "face_forward",
  "text_dominant",
  "split_panel",
  "cinematic_wide",
  "product_focus",
  "curiosity_gap",
] as const;
export type ThumbnailArchetype = (typeof THUMBNAIL_ARCHETYPES)[number];

export const THUMBNAIL_BRIEF_SCHEMA_VERSION = "thumbnail-brief-v1";

function maxWords(n: number, label: string) {
  return z
    .string()
    .trim()
    .refine(
      (s) => s.split(/\s+/).filter(Boolean).length <= n,
      `${label} must be <= ${n} words`
    );
}

export const ThumbnailBriefVariantEntrySchema = z.object({
  variant_type: z.enum(THUMBNAIL_VARIANT_TYPES),
});

export const ThumbnailBriefSchema = z
  .object({
    schemaVersion: z.literal(THUMBNAIL_BRIEF_SCHEMA_VERSION),

    // Headline/sub_text are rendered in code only (Track C), so keep them concise.
    headline_text: maxWords(7, "headline_text"),
    sub_text: z.string().trim().min(1).max(100).optional(),

    emotion_target: z.enum(THUMBNAIL_EMOTION_TARGETS),
    archetype: z.enum(THUMBNAIL_ARCHETYPES),

    // Rendering-affecting params (stored for deterministic composition).
    face_prominence: z.number().min(0).max(1).optional(),
    // Aligned to doc contract scale [0..1].
    text_size_ratio: z.number().min(0).max(1).optional(),
    colour_temperature: z.enum(THUMBNAIL_COLOUR_TEMPERATURES).optional(),
    contrast_level: z.enum(THUMBNAIL_CONTRAST_LEVELS).optional(),
    font_family: z.string().trim().min(1).max(80).optional(),
    font_weight: z.enum(THUMBNAIL_FONT_WEIGHTS).optional(),

    // Evidence linking.
    primary_frame_id: z.string().optional(),
    secondary_frame_id: z.string().optional(),
    // Strategy context parity fields.
    topic_tags: z.array(z.string().trim().min(1)).max(20).optional(),
    use_uploaded_photo: z.boolean().optional(),
    photo_id: z.string().optional(),

    // Exactly 4 variants from the allowed type set.
    variants: z
      .array(ThumbnailBriefVariantEntrySchema)
      .length(4)
      .refine(
        (arr) => new Set(arr.map((v) => v.variant_type)).size === 4,
        "variants[] must contain each allowed type exactly once"
      ),
  })
  .strict();

export type ThumbnailBrief = z.infer<typeof ThumbnailBriefSchema>;

