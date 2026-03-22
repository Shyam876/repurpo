import { z } from "zod";

import {
  THUMBNAIL_ARCHETYPES,
  THUMBNAIL_EMOTION_TARGETS,
  THUMBNAIL_VARIANT_TYPES,
  THUMBNAIL_COLOUR_TEMPERATURES,
  THUMBNAIL_CONTRAST_LEVELS,
  THUMBNAIL_FONT_WEIGHTS,
} from "./ThumbnailBrief";

export const THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION = "hybrid-v1" as const;

const ALLOWED_FONT_FAMILIES = ["Inter", "Bebas Neue", "Montserrat", "Oswald"] as const;
export type AllowedHybridFontFamily = (typeof ALLOWED_FONT_FAMILIES)[number];

const ENHANCEMENT_TEMPLATES = [
  "hard_white_outline",
  "colour_glow",
  "drop_shadow",
  "rim_light",
  "speed_lines",
  "particle_burst",
  "vignette_clean",
  "cinematic_grade",
  "neon_outline",
  "halftone_bg",
] as const;
export type EnhancementTemplate = (typeof ENHANCEMENT_TEMPLATES)[number];

function maxWordsHeadline(s: string): string {
  const words = s.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 7) return s.trim();
  return `${words.slice(0, 7).join(" ")}…`;
}

const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const ForegroundAssetSchema = z.object({
  asset_id: z.string().min(1),
  asset_type: z.enum(["frame", "photo"]),
  storage_path: z.string().min(1),
  role: z.enum(["primary_subject", "secondary_subject", "product"]),
  face_detected: z.boolean(),
});

export const SubjectZoneSchema = z.object({
  asset_id: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  scale: z.number(),
  h_align: z.enum(["left", "centre", "right"]),
  v_align: z.enum(["top", "centre", "bottom"]),
});

export const TextZoneSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  avoid_rects: z.array(RectSchema),
  contrast_treatment: z.enum(["clean", "shadow", "outline", "backed"]),
});

export const PlacementMapSchema = z.object({
  canvas_width: z.literal(1280),
  canvas_height: z.literal(720),
  subject_zones: z.array(SubjectZoneSchema),
  text_zone: TextZoneSchema,
  quiet_zones: z.array(RectSchema),
  face_exclusion_rects: z.array(RectSchema),
});

export const VariantSpecSchema = z.object({
  variant_type: z.enum(THUMBNAIL_VARIANT_TYPES),
  archetype_override: z.enum(THUMBNAIL_ARCHETYPES).optional(),
  enhancement_templates: z.array(z.enum(ENHANCEMENT_TEMPLATES)),
  text_template_id: z.string().min(1),
  colour_temperature_override: z.enum(THUMBNAIL_COLOUR_TEMPERATURES).optional(),
  contrast_override: z.enum(["low", "medium", "high"]).optional(),
});

export const ThumbnailBriefHybridSchema = z
  .object({
    schemaVersion: z.literal(THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION),
    brief_id: z.string().optional(),
    headline_text: z
      .string()
      .transform((s) => maxWordsHeadline(s))
      .pipe(z.string().min(1)),
    sub_text: z.string().max(120).optional(),
    emotion_target: z.enum(THUMBNAIL_EMOTION_TARGETS),
    archetype: z.enum(THUMBNAIL_ARCHETYPES),
    face_prominence: z.number().min(0).max(1).optional(),
    text_size_ratio: z.number().min(0).max(1).optional(),
    colour_temperature: z.enum(THUMBNAIL_COLOUR_TEMPERATURES).optional(),
    contrast_level: z.enum(THUMBNAIL_CONTRAST_LEVELS).optional(),
    font_family: z
      .string()
      .transform((s) => {
        const t = s.trim();
        return (ALLOWED_FONT_FAMILIES as readonly string[]).includes(t)
          ? (t as AllowedHybridFontFamily)
          : ("Montserrat" as AllowedHybridFontFamily);
      }),
    font_weight: z.enum(THUMBNAIL_FONT_WEIGHTS).optional(),
    topic_tags: z.array(z.string().trim().min(1)).max(24).optional(),
    primary_frame_id: z.string().optional(),
    secondary_frame_id: z.string().optional(),
    use_uploaded_photo: z.boolean().optional(),
    photo_id: z.string().optional(),
    foreground_assets: z.array(ForegroundAssetSchema).min(1),
    background_source: z.string().optional(),
    placement_map: PlacementMapSchema.optional(),
    variant_specs: z
      .array(VariantSpecSchema)
      .length(4)
      .refine(
        (arr) => new Set(arr.map((v) => v.variant_type)).size === 4,
        "variant_specs must include each variant type once"
      ),
    enhancement_templates: z.array(z.enum(ENHANCEMENT_TEMPLATES)).optional(),
    dominant_palette_snapshot: z.array(z.string()).max(12).default([]),
    variant_seeds: z
      .object({
        safe: z.number().int().optional(),
        bold: z.number().int().optional(),
        curiosity_gap: z.number().int().optional(),
        minimal: z.number().int().optional(),
      })
      .optional(),
  })
  .strict();

export type ThumbnailBriefHybrid = z.infer<typeof ThumbnailBriefHybridSchema>;
export type ForegroundAsset = z.infer<typeof ForegroundAssetSchema>;
export type PlacementMap = z.infer<typeof PlacementMapSchema>;
export type VariantSpec = z.infer<typeof VariantSpecSchema>;
export type Rect = z.infer<typeof RectSchema>;
export type SubjectZone = z.infer<typeof SubjectZoneSchema>;

export function parseThumbnailBriefHybrid(input: unknown): ThumbnailBriefHybrid {
  return ThumbnailBriefHybridSchema.parse(input);
}
