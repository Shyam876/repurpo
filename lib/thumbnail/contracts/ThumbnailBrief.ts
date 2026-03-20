import { z } from "zod";

export const THUMBNAIL_VARIANT_TYPES = ["safe", "bold", "curiosity_gap", "minimal"] as const;
export type ThumbnailVariantType = (typeof THUMBNAIL_VARIANT_TYPES)[number];

export const THUMBNAIL_EMOTION_TARGETS = ["curiosity", "shock", "warmth", "hype", "authority"] as const;
export type ThumbnailEmotionTarget = (typeof THUMBNAIL_EMOTION_TARGETS)[number];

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
    text_size_ratio: z.number().min(0.5).max(1.5).optional(),
    colour_temperature: z.string().trim().optional(),
    contrast_level: z.string().trim().optional(),
    font_weight: z.string().trim().optional(),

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

