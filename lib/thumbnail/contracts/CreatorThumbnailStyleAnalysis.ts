import { z } from "zod";

import {
  THUMBNAIL_ARCHETYPES,
  THUMBNAIL_EMOTION_TARGETS,
  type ThumbnailArchetype,
  type ThumbnailEmotionTarget,
} from "./ThumbnailBrief";

export const CREATOR_THUMBNAIL_STYLE_ANALYSIS_SCHEMA_VERSION = "creator-thumbnail-style-analysis-v1";

const HEX_REGEX = /^#([0-9a-fA-F]{6})$/;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function normalizeHexToRRGGBB(raw: string): string {
  const s = raw.trim();
  if (!s) throw new Error("Empty hex");

  const withHash = s.startsWith("#") ? s : `#${s}`;
  const hex = withHash.toUpperCase();

  if (!HEX_REGEX.test(hex)) {
    // Attempt to handle 0xRRGGBB or RRGGBB-like inputs.
    const stripped = s.replace(/^0x/i, "").replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(stripped)) {
      return `#${stripped.toUpperCase()}`;
    }
    throw new Error(`Invalid hex: ${raw}`);
  }

  return hex;
}

function normalizeArchetype(raw: string): ThumbnailArchetype {
  const s = raw.trim().toLowerCase().replace(/[_\s-]+/g, "");
  const options = new Map<string, ThumbnailArchetype>([
    ["faceforward", "face_forward"],
    ["textdominant", "text_dominant"],
    ["splitpanel", "split_panel"],
    ["cinematicwide", "cinematic_wide"],
    ["productfocus", "product_focus"],
    ["curiositygap", "curiosity_gap"],
  ]);
  const found = options.get(s);
  if (!found) throw new Error(`Unknown archetype: ${raw}`);
  return found;
}

function normalizeEmotion(raw: string): ThumbnailEmotionTarget {
  const s = raw.trim().toLowerCase();
  if (s.includes("curiosity")) return "curiosity";
  if (s.includes("shock")) return "shock";
  if (s.includes("warmth")) return "warmth";
  if (s.includes("hype")) return "hype";
  if (s.includes("authority")) return "authority";
  throw new Error(`Unknown emotion: ${raw}`);
}

function normalizeColourTemperature(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s.includes("warm")) return "warm";
  if (s.includes("cool") || s.includes("cold")) return "cool";
  if (s.includes("neutral")) return "neutral";
  // Keep it permissive but normalized.
  return raw.trim();
}

function normalizeContrastLevel(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s.includes("low")) return "low";
  if (s.includes("auto") || s.includes("medium")) return "auto";
  if (s.includes("high")) return "high";
  return raw.trim();
}

function normalizeFontWeight(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s.includes("light")) return "light";
  if (s.includes("medium")) return "medium";
  if (s.includes("bold") || s.includes("heavy") || s.includes("black")) return "bold";
  return raw.trim();
}

export const CreatorThumbnailDominantColorSchema = z
  .string()
  .trim()
  .transform((v) => normalizeHexToRRGGBB(v));

export const CreatorThumbnailStyleAnalysisOutputSchema = z
  .object({
    archetype: z.string().trim().transform((v) => normalizeArchetype(v)),

    face_prominence: z.coerce.number().finite().transform((n) => clamp(n, 0, 1)),
    text_size_ratio: z.coerce.number().finite().transform((n) => clamp(n, 0.5, 1.5)),

    colour_temperature: z.string().trim().transform((v) => normalizeColourTemperature(v)),
    contrast_level: z.string().trim().transform((v) => normalizeContrastLevel(v)),
    font_weight: z.string().trim().transform((v) => normalizeFontWeight(v)),

    emotion: z.string().trim().transform((v) => normalizeEmotion(v)),

    // Vision output can contain more than we need; later stages select top-5 buckets deterministically.
    dominant_colors: z.array(CreatorThumbnailDominantColorSchema).min(3).max(10),
  })
  .strict();

export type CreatorThumbnailStyleAnalysisOutput = z.infer<typeof CreatorThumbnailStyleAnalysisOutputSchema>;

export function parseCreatorThumbnailStyleAnalysisOutput(input: unknown): CreatorThumbnailStyleAnalysisOutput {
  return CreatorThumbnailStyleAnalysisOutputSchema.parse(input);
}

export function safeParseCreatorThumbnailStyleAnalysisOutput(
  input: unknown
): { success: true; data: CreatorThumbnailStyleAnalysisOutput } | { success: false; error: Error } {
  const res = CreatorThumbnailStyleAnalysisOutputSchema.safeParse(input);
  if (res.success) return { success: true, data: res.data };
  return { success: false, error: res.error instanceof Error ? res.error : new Error("Invalid analysis output") };
}

