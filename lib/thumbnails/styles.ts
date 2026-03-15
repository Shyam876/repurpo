/**
 * Thumbnail and poster style definitions for Priority 2.
 * Each style has an id (config value), label (UI), and prompt phrase prepended to headline.
 */

export const THUMBNAIL_STYLE_IDS = [
  "professional",
  "animated",
  "techie",
  "minimal",
  "bold",
] as const;

export type ThumbnailStyleId = (typeof THUMBNAIL_STYLE_IDS)[number];

export const DEFAULT_THUMBNAIL_STYLE: ThumbnailStyleId = "professional";

/** UI label per style */
export const THUMBNAIL_STYLE_LABELS: Record<ThumbnailStyleId, string> = {
  professional: "Professional",
  animated: "Animated",
  techie: "Techie",
  minimal: "Minimal",
  bold: "Bold",
};

/**
 * Prompt phrase prepended before headline for image generation.
 * Style-first so the model prioritizes the look; kept concise to leave room for headline (200 char cap).
 */
const STYLE_PROMPT_PHRASES: Record<ThumbnailStyleId, string> = {
  professional:
    "Professional LinkedIn-style thumbnail, clean and trustworthy, corporate, well-lit. ",
  animated:
    "Dynamic animated thumbnail, high energy, motion and impact, eye-catching. ",
  techie:
    "Tech conference style thumbnail, modern dev aesthetic, screens and code, sleek. ",
  minimal:
    "Minimal thumbnail, simple composition, negative space, single clear focal point, calm. ",
  bold: "Bold click-worthy thumbnail, strong contrast, punchy colors, high impact. ",
};

export function getStylePromptPrefix(style: string): string {
  const id = THUMBNAIL_STYLE_IDS.includes(style as ThumbnailStyleId)
    ? (style as ThumbnailStyleId)
    : DEFAULT_THUMBNAIL_STYLE;
  return STYLE_PROMPT_PHRASES[id];
}

/**
 * Lead instruction so fal preserves people and objects and only changes background/filters/lighting.
 * Placed at the start of the prompt so it is never truncated when we slice to FAL_PROMPT_MAX_LENGTH.
 */
export const PROMPT_PRESERVE_SUBJECTS_LEAD =
  "Preserve all people and objects in the image exactly as they are. Only change backgrounds, lighting, and apply stylistic filters. ";

/**
 * Build full prompt for thumbnail/poster: style prefix + headline, optionally + subline (e.g. CTA).
 * When preserveSubjects is true, the preservation instruction is prepended (so it is never truncated).
 * Trims and collapses spaces; result is sliced to 200 chars when sent to fal (end is cut, so lead is kept).
 */
export function buildStyledPrompt(
  style: string,
  headline: string,
  subline?: string,
  preserveSubjects?: boolean
): string {
  const prefix = getStylePromptPrefix(style);
  const content = subline
    ? `${headline.trim()} - ${subline.trim()}`
    : headline.trim();
  const base = (prefix + content).replace(/\s+/g, " ").trim();
  const full = preserveSubjects ? PROMPT_PRESERVE_SUBJECTS_LEAD + base : base;
  return full.replace(/\s+/g, " ").trim();
}
