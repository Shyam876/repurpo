import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import {
  ThumbnailBriefSchema,
  THUMBNAIL_BRIEF_SCHEMA_VERSION,
  THUMBNAIL_VARIANT_TYPES,
  THUMBNAIL_COLOUR_TEMPERATURES,
  THUMBNAIL_CONTRAST_LEVELS,
  THUMBNAIL_FONT_WEIGHTS,
  type ThumbnailArchetype,
  type ThumbnailEmotionTarget,
} from "../contracts/ThumbnailBrief";
import type { CreatorTasteModel as CreatorTasteModelContract } from "../contracts/CreatorTasteModel";
import type { VideoContentContext } from "./video-content-context";

export interface StrategyInput {
  title: string | null;
  topicTags: string[];
  chapterTitles: string[];
  moments: Array<{ label?: string; reason?: string }>;
  topFrameIds: string[];
  photoIds: string[];
  tasteModel: CreatorTasteModelContract | null;
  /** Content kit / transcript context (blueprint Appendix G). */
  videoContentContext?: VideoContentContext | null;
}

type JsonRecord = Record<string, unknown>;

function asRecord(v: unknown): JsonRecord {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as JsonRecord) : {};
}

function extractJsonFromResponse(text: string): string {
  const trimmed = text.trim();
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) return codeBlockMatch[1]!.trim();
  return trimmed;
}

function pickFirstString(obj: JsonRecord, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

function normalizeVariantType(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase().replace(/[-\s]/g, "_");
  if (v === "safe" || v === "bold" || v === "curiosity_gap" || v === "minimal") return v;
  if (v === "curiosity") return "curiosity_gap";
  return undefined;
}

function normalizeColourTemperature(raw: unknown): (typeof THUMBNAIL_COLOUR_TEMPERATURES)[number] | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return THUMBNAIL_COLOUR_TEMPERATURES.find((x) => x === v);
}

function normalizeContrastLevel(raw: unknown): (typeof THUMBNAIL_CONTRAST_LEVELS)[number] | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "auto") return "medium";
  return THUMBNAIL_CONTRAST_LEVELS.find((x) => x === v);
}

function normalizeFontWeight(raw: unknown): (typeof THUMBNAIL_FONT_WEIGHTS)[number] | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "semibold") return "bold";
  return THUMBNAIL_FONT_WEIGHTS.find((x) => x === v);
}

function normalizeModelOutput(parsed: unknown, input: StrategyInput): unknown {
  const obj = asRecord(parsed);
  const schemaVersion =
    pickFirstString(obj, ["schemaVersion", "schema_version"]) ?? THUMBNAIL_BRIEF_SCHEMA_VERSION;
  const rawHeadline = pickFirstString(obj, ["headline_text", "headline", "title", "video_title"]);
  const headline = pickHeadlineFromContext(input, rawHeadline);
  const emotionFromContext = input.videoContentContext?.emotionTarget;
  const emotion =
    pickFirstString(obj, ["emotion_target", "emotion"]) ??
    (emotionFromContext ? emotionFromContext : inferEmotionFromTitle(input.title));
  const archetype =
    pickFirstString(obj, ["archetype"]) ?? (input.tasteModel?.archetype ?? "text_dominant");

  const variantsRaw = Array.isArray(obj.variants) ? obj.variants : [];
  const normalizedVariants = variantsRaw
    .map((item) => {
      const rec = asRecord(item);
      const t =
        normalizeVariantType(rec.variant_type) ??
        normalizeVariantType(rec.variantType) ??
        normalizeVariantType(rec.type);
      return t ? { variant_type: t } : null;
    })
    .filter(Boolean) as Array<{ variant_type: string }>;

  const variantSet = new Set(normalizedVariants.map((v) => v.variant_type));
  for (const required of THUMBNAIL_VARIANT_TYPES) {
    if (!variantSet.has(required)) {
      normalizedVariants.push({ variant_type: required });
    }
  }

  return {
    schemaVersion,
    headline_text: headline,
    sub_text: pickFirstString(obj, ["sub_text", "subtitle"]),
    emotion_target: emotion,
    archetype,
    face_prominence:
      typeof obj.face_prominence === "number" ? obj.face_prominence : input.tasteModel?.face_prominence,
    text_size_ratio: Math.max(
      0,
      Math.min(
        1,
        typeof obj.text_size_ratio === "number" ? obj.text_size_ratio : (input.tasteModel?.text_size_ratio ?? 0.6)
      )
    ),
    colour_temperature:
      normalizeColourTemperature(pickFirstString(obj, ["colour_temperature"])) ??
      normalizeColourTemperature(input.tasteModel?.colour_temperature) ??
      "neutral",
    contrast_level:
      normalizeContrastLevel(pickFirstString(obj, ["contrast_level"])) ??
      normalizeContrastLevel(input.tasteModel?.contrast_level) ??
      "medium",
    font_family: pickFirstString(obj, ["font_family"]) ?? "Inter",
    font_weight:
      normalizeFontWeight(pickFirstString(obj, ["font_weight"])) ??
      normalizeFontWeight(input.tasteModel?.font_weight) ??
      "bold",
    primary_frame_id:
      pickFirstString(obj, ["primary_frame_id", "primaryFrameId"]) ?? input.topFrameIds[0],
    secondary_frame_id:
      pickFirstString(obj, ["secondary_frame_id", "secondaryFrameId"]) ??
      input.topFrameIds[1] ??
      input.topFrameIds[0],
    topic_tags: Array.isArray(obj.topic_tags)
      ? obj.topic_tags.filter((x) => typeof x === "string").map((x) => String(x))
      : input.topicTags,
    use_uploaded_photo:
      typeof obj.use_uploaded_photo === "boolean" ? obj.use_uploaded_photo : input.photoIds.length > 0,
    photo_id: pickFirstString(obj, ["photo_id", "photoId"]) ?? input.photoIds[0],
    variants: normalizedVariants.slice(0, 4),
  };
}

function wordsUpTo7(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7)
    .join(" ");
}

function isPlaceholderHeadline(s: string): boolean {
  const t = s.toLowerCase().trim();
  if (!t) return true;
  if (/test-v|placeholder/.test(t)) return true;
  if (/^v\d+\.\d+/i.test(t)) return true;
  return false;
}

function pickHeadlineFromContext(input: StrategyInput, modelHeadline: string | undefined): string {
  const fromKit = input.videoContentContext?.topTitle?.trim();
  if (fromKit && fromKit.length > 0) return wordsUpTo7(fromKit);
  const candidate = modelHeadline ?? input.title ?? "";
  if (!isPlaceholderHeadline(candidate)) return wordsUpTo7(candidate);
  const projectTitle = input.title?.trim();
  if (projectTitle && !isPlaceholderHeadline(projectTitle)) return wordsUpTo7(projectTitle);
  return "Make Better Thumbnails";
}

function inferEmotionFromTitle(title: string | null): ThumbnailEmotionTarget {
  const t = (title ?? "").toLowerCase();
  if (/(secret|why|how|mistake|truth|shocking|unexpected|\?)/.test(t)) return "curiosity";
  if (/(best|proven|system|framework|authority)/.test(t)) return "authority";
  if (/(crazy|insane|wow|explode|massive)/.test(t)) return "hype";
  if (/(story|journey|personal|learned)/.test(t)) return "warmth";
  return "curiosity";
}

function deterministicFallback(input: StrategyInput) {
  const fallbackArchetype: ThumbnailArchetype = (input.tasteModel?.archetype as ThumbnailArchetype) ?? "text_dominant";
  const headline = pickHeadlineFromContext(input, undefined);
  return {
    schemaVersion: THUMBNAIL_BRIEF_SCHEMA_VERSION,
    headline_text: headline || "Make Better Thumbnails",
    sub_text: undefined,
    emotion_target: input.videoContentContext?.emotionTarget ?? inferEmotionFromTitle(input.title),
    archetype: fallbackArchetype,
    face_prominence: input.tasteModel?.face_prominence ?? 0.5,
    text_size_ratio: Math.max(0, Math.min(1, input.tasteModel?.text_size_ratio ?? 0.6)),
    colour_temperature: normalizeColourTemperature(input.tasteModel?.colour_temperature) ?? "neutral",
    contrast_level: normalizeContrastLevel(input.tasteModel?.contrast_level) ?? "medium",
    font_family: "Inter",
    font_weight: normalizeFontWeight(input.tasteModel?.font_weight) ?? "bold",
    primary_frame_id: input.topFrameIds[0],
    secondary_frame_id: input.topFrameIds[1] ?? input.topFrameIds[0],
    variants: THUMBNAIL_VARIANT_TYPES.map((v) => ({ variant_type: v })),
  };
}

function buildPrompt(input: StrategyInput): string {
  const payload = {
    title: input.title,
    topicTags: input.topicTags,
    chapterTitles: input.chapterTitles,
    moments: input.moments,
    topFrameIds: input.topFrameIds.slice(0, 5),
    photoIds: input.photoIds.slice(0, 10),
    creatorTasteModel: input.tasteModel,
    constraints: {
      headline_words_max: 7,
      variants_exact_types: THUMBNAIL_VARIANT_TYPES,
    },
  };
  return `Generate one ThumbnailBrief JSON object only, no markdown.
Must conform to this schema version: ${THUMBNAIL_BRIEF_SCHEMA_VERSION}.
Use topFrameIds for primary_frame_id/secondary_frame_id.
Include exactly 4 variants, one for each allowed type.
Input:\n${JSON.stringify(payload)}`;
}

async function generateWithAnthropic(prompt: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not configured");
  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_THUMBNAIL_MODEL ?? "claude-sonnet-4-20250514";
  const message = await client.messages.create({
    model,
    max_tokens: 1200,
    system: "You output valid JSON only. No prose.",
    messages: [{ role: "user", content: prompt }],
  });
  const block = message.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") throw new Error("Anthropic returned no text");
  return block.text;
}

async function generateWithOpenAI(prompt: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY not configured");
  const openai = new OpenAI({ apiKey });
  const model = process.env.OPENAI_THUMBNAIL_MODEL ?? "gpt-4o-mini";
  const completion = await openai.chat.completions.create({
    model,
    max_tokens: 1200,
    messages: [
      { role: "system", content: "You output valid JSON only. No prose." },
      { role: "user", content: prompt },
    ],
  });
  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error("OpenAI returned no text");
  return content;
}

export async function generateThumbnailBrief(input: StrategyInput) {
  const prompt = buildPrompt(input);
  const provider = (process.env.THUMBNAIL_STRATEGY_PROVIDER ?? "anthropic").toLowerCase().trim();
  const allowFallback = process.env.THUMBNAIL_STRATEGY_ALLOW_FALLBACK === "true";

  let raw: string;
  try {
    raw = provider === "openai" ? await generateWithOpenAI(prompt) : await generateWithAnthropic(prompt);
  } catch (err) {
    if (!allowFallback) throw err;
    const fallback = deterministicFallback(input);
    return ThumbnailBriefSchema.parse(fallback);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonFromResponse(raw));
  } catch (err) {
    if (!allowFallback) {
      throw new Error(`Strategy model returned non-JSON output: ${(err as Error).message}`);
    }
    parsed = deterministicFallback(input);
  }

  const normalized = ThumbnailBriefSchema.parse(normalizeModelOutput(parsed, input));
  if (normalized.headline_text.trim().split(/\s+/).filter(Boolean).length > 7) {
    normalized.headline_text = wordsUpTo7(normalized.headline_text);
  }
  return ThumbnailBriefSchema.parse(normalized);
}
