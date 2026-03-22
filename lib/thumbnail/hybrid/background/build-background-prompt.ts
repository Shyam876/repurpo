import type { ThumbnailArchetype, ThumbnailEmotionTarget } from "../../contracts/ThumbnailBrief";
import { BACKGROUND_PROMPT_TEMPLATES } from "./prompt-templates";

export const BACKGROUND_NEGATIVE_PROMPT =
  "people, person, face, faces, hands, text, watermark, logo, signature, ui, screenshot, typography";

export interface BackgroundPromptConfig {
  template_key: string;
  archetype: ThumbnailArchetype;
  emotion_target: ThumbnailEmotionTarget;
  topic_tags: string[];
  dominant_palette: string[];
  placement_hint?: string;
}

export function mergePromptSegments(baseTemplate: string, dynamic: string): string {
  const a = baseTemplate.trim().replace(/[.,;]+$/, "");
  const b = dynamic.trim().replace(/^[.,;\s]+/, "");
  if (!b) return a;
  return `${a}, ${b}`;
}

export function buildBackgroundPrompt(config: BackgroundPromptConfig): string {
  const base = BACKGROUND_PROMPT_TEMPLATES[config.template_key] ?? BACKGROUND_PROMPT_TEMPLATES["face_forward_curiosity"]!;
  const parts: string[] = [];
  parts.push(`archetype mood: ${config.archetype}, emotion: ${config.emotion_target}`);
  if (config.dominant_palette.length) {
    parts.push(`color harmony hints: ${config.dominant_palette.slice(0, 5).join(", ")}`);
  }
  if (config.topic_tags.length) {
    parts.push(`themes and topics: ${config.topic_tags.slice(0, 8).join(", ")}`);
  }
  if (config.placement_hint) {
    parts.push(config.placement_hint);
  }
  parts.push("absolutely no people, no faces, no text in frame");
  return mergePromptSegments(base, parts.join("; "));
}
