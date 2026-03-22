import type { ThumbnailArchetype, ThumbnailEmotionTarget, ThumbnailVariantType } from "../../contracts/ThumbnailBrief";

/** Appendix B — template keys for Flux background prompts. */
export const BACKGROUND_PROMPT_TEMPLATES: Record<string, string> = {
  face_forward_curiosity:
    "Cinematic empty studio background, soft gradient, space for a subject on one side, dramatic but clean lighting, no people, no text",
  face_forward_hype:
    "High energy abstract background, dynamic light streaks, neon accents, dark moody atmosphere, no people, no text",
  face_forward_shock:
    "Dramatic stormy abstract backdrop, bold contrast, tension, empty space for subject, no people, no text",
  face_forward_authority:
    "Professional dark office or bookshelf blur background, premium corporate feel, no people, no text",
  text_dominant_warm:
    "Soft warm gradient backdrop, minimal texture, generous negative space for typography, no people, no text",
  text_dominant_cool:
    "Cool blue-grey minimal gradient, subtle grain, clean modern backdrop, no people, no text",
  cinematic_wide_curiosity:
    "Wide cinematic landscape blur, atmospheric haze, rule of thirds negative space, epic scale, no people, no text",
  cinematic_wide_authority:
    "Premium wide interior blur, luxury neutral tones, depth of field, no people, no text",
  product_focus_neutral:
    "Clean minimal product podium environment, soft studio lighting, neutral tones, no people, no text",
  product_focus_warm:
    "Warm lifestyle tabletop blur, cozy soft light, subtle bokeh, no people, no text",
  curiosity_gap_mystery:
    "Mysterious foggy abstract scene, dark edges, spotlight center, intrigue, no people, no text",
  split_panel_contrast:
    "Split tone abstract backdrop, two contrasting color fields, clear separation, no people, no text",
  gaming_hype:
    "Esports neon grid abstract, electric purple and cyan glow, energetic, no people, no text",
  education_authority:
    "Clean chalkboard or lecture hall blur, academic trustworthy mood, no people, no text",
};

export function resolveBackgroundTemplateKey(options: {
  archetype: ThumbnailArchetype;
  emotion: ThumbnailEmotionTarget;
  variantType: ThumbnailVariantType;
}): string {
  const { archetype, emotion, variantType } = options;
  const map: Record<string, string> = {
    face_forward_curiosity: "face_forward_curiosity",
    face_forward_hype: "face_forward_hype",
    face_forward_shock: "face_forward_shock",
    face_forward_warmth: "face_forward_curiosity",
    face_forward_authority: "face_forward_authority",
    text_dominant_curiosity: "text_dominant_cool",
    text_dominant_shock: "text_dominant_cool",
    text_dominant_warmth: "text_dominant_warm",
    text_dominant_hype: "text_dominant_warm",
    text_dominant_authority: "text_dominant_cool",
    cinematic_wide_curiosity: "cinematic_wide_curiosity",
    cinematic_wide_shock: "cinematic_wide_curiosity",
    cinematic_wide_warmth: "cinematic_wide_curiosity",
    cinematic_wide_hype: "cinematic_wide_curiosity",
    cinematic_wide_authority: "cinematic_wide_authority",
    product_focus_curiosity: "product_focus_neutral",
    product_focus_shock: "product_focus_neutral",
    product_focus_warmth: "product_focus_warm",
    product_focus_hype: "product_focus_warm",
    product_focus_authority: "product_focus_neutral",
    curiosity_gap_curiosity: "curiosity_gap_mystery",
    curiosity_gap_shock: "curiosity_gap_mystery",
    curiosity_gap_warmth: "curiosity_gap_mystery",
    curiosity_gap_hype: "gaming_hype",
    curiosity_gap_authority: "education_authority",
    split_panel_curiosity: "split_panel_contrast",
    split_panel_shock: "split_panel_contrast",
    split_panel_warmth: "split_panel_contrast",
    split_panel_hype: "gaming_hype",
    split_panel_authority: "split_panel_contrast",
  };
  const k = `${archetype}_${emotion}` as keyof typeof map;
  const base = map[k] ?? "face_forward_curiosity";
  if (variantType === "bold") return base.includes("gaming") ? base : "gaming_hype";
  if (variantType === "minimal") return base.replace("hype", "authority").replace("gaming", "education_authority");
  if (variantType === "curiosity_gap") return "curiosity_gap_mystery";
  return base;
}
