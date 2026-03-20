import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

import type { CreatorThumbnailStyleAnalysisOutput } from "../contracts/CreatorThumbnailStyleAnalysis";
import {
  CreatorThumbnailStyleAnalysisOutputSchema,
} from "../contracts/CreatorThumbnailStyleAnalysis";

const ANALYSIS_PROVIDER_ANTHROPIC = "anthropic";
const ANALYSIS_PROVIDER_OPENAI = "openai";
const DEFAULT_PROVIDER = ANALYSIS_PROVIDER_ANTHROPIC;

const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-20250514";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

function extractJsonFromResponse(text: string): string {
  const trimmed = text.trim();
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) return codeBlockMatch[1].trim();
  return trimmed;
}

const VISION_SYSTEM_PROMPT = `You are a thumbnail style analyst. You must return ONLY valid JSON, no markdown, no commentary.`;

const VISION_USER_PROMPT = `Analyze this YouTube thumbnail image and extract strict JSON fields.

Return a single JSON object with EXACTLY these keys:
- "archetype" (one of: face_forward, text_dominant, split_panel, cinematic_wide, product_focus, curiosity_gap)
- "face_prominence" (number between 0 and 1)
- "text_size_ratio" (number between 0.5 and 1.5)
- "colour_temperature" (string: warm, cool, or neutral)
- "contrast_level" (string: low, auto, or high)
- "font_weight" (string: light, medium, or bold)
- "emotion" (one of: curiosity, shock, warmth, hype, authority)
- "dominant_colors" (array of hex strings in the form "#RRGGBB", at least 3 and at most 10 items)

Rules:
- dominant_colors should be your best guess of the main palette colors.
- Use only the allowed enum values where specified.
- All numbers must be real numbers (not strings).
`;

export async function analyzeCreatorThumbnailStyleFromImageBase64(options: {
  imageBase64: string;
  imageMimeType: "image/jpeg" | "image/png";
}): Promise<CreatorThumbnailStyleAnalysisOutput> {
  const rawProvider = (process.env.ANALYSIS_PROVIDER ?? DEFAULT_PROVIDER).toLowerCase().trim();
  const provider =
    rawProvider === ANALYSIS_PROVIDER_OPENAI ? ANALYSIS_PROVIDER_OPENAI : ANALYSIS_PROVIDER_ANTHROPIC;

  const rawResponse =
    provider === ANALYSIS_PROVIDER_OPENAI
      ? await analyzeWithOpenAI(options.imageBase64, options.imageMimeType)
      : await analyzeWithAnthropic(options.imageBase64, options.imageMimeType);

  const jsonStr = extractJsonFromResponse(rawResponse);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error(`Failed to parse vision response as JSON: ${(e as Error).message}`);
  }

  const validated = CreatorThumbnailStyleAnalysisOutputSchema.parse(parsed);
  return validated;
}

async function analyzeWithOpenAI(imageBase64: string, imageMimeType: "image/jpeg" | "image/png"): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
  const openai = new OpenAI({ apiKey });
  const model = process.env.OPENAI_ANALYSIS_MODEL ?? OPENAI_DEFAULT_MODEL;

  const completion = await openai.chat.completions.create({
    model,
    max_tokens: 900,
    messages: [
      {
        role: "system",
        content: VISION_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: [
          {
            type: "image_url",
            image_url: {
              url: `data:${imageMimeType};base64,${imageBase64}`,
            },
          },
          { type: "text", text: VISION_USER_PROMPT },
        ],
      },
    ],
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error("OpenAI returned no text content");
  return content;
}

async function analyzeWithAnthropic(imageBase64: string, imageMimeType: "image/jpeg" | "image/png"): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_ANALYSIS_MODEL ?? ANTHROPIC_DEFAULT_MODEL;

  const message = await client.messages.create({
    model,
    max_tokens: 900,
    system: VISION_SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: imageMimeType,
              data: imageBase64,
            },
          },
          { type: "text", text: VISION_USER_PROMPT },
        ],
      },
    ],
  });

  const block = message.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") throw new Error("Claude returned no text content");
  return block.text;
}

