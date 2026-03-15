/**
 * Priority 4: Label keyframes by shot type (person / screen / other) via vision API.
 * Uses ANALYSIS_PROVIDER (openai | anthropic) and same API keys as analysis/copy.
 * Fallback: if vision is unavailable or fails, all frames get label "other".
 */
import { readFile } from "fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { CandidateFrame } from "./frames";

const ANALYSIS_PROVIDER_ANTHROPIC = "anthropic";
const ANALYSIS_PROVIDER_OPENAI = "openai";
const DEFAULT_PROVIDER = ANALYSIS_PROVIDER_ANTHROPIC;

const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-20250514";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

export type ShotTypeLabel = "person" | "screen" | "other";

export interface LabeledFrame extends CandidateFrame {
  label: ShotTypeLabel;
}

function normalizeLabel(raw: string): ShotTypeLabel {
  const lower = raw.toLowerCase().trim();
  if (lower === "person" || lower === "face") return "person";
  if (lower === "screen" || lower === "computer" || lower === "monitor" || lower === "display") return "screen";
  return "other";
}

const VISION_PROMPT = `Look at this image. What is the primary subject? Reply with exactly one word:
- person (person or face clearly visible)
- screen (computer screen, monitor, or display showing content)
- other (anything else: slide, product, landscape, abstract, etc.)

Reply with only that one word, nothing else.`;

async function labelFrameWithOpenAI(imageBase64: string): Promise<ShotTypeLabel> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return "other";

  const openai = new OpenAI({ apiKey });
  const model = process.env.OPENAI_ANALYSIS_MODEL ?? OPENAI_DEFAULT_MODEL;

  const completion = await openai.chat.completions.create({
    model,
    max_tokens: 20,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image_url",
            image_url: { url: `data:image/png;base64,${imageBase64}` },
          },
          { type: "text", text: VISION_PROMPT },
        ],
      },
    ],
  });

  const text = completion.choices[0]?.message?.content?.trim();
  if (!text) return "other";
  return normalizeLabel(text);
}

async function labelFrameWithAnthropic(imageBase64: string): Promise<ShotTypeLabel> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return "other";

  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_ANALYSIS_MODEL ?? ANTHROPIC_DEFAULT_MODEL;

  const message = await client.messages.create({
    model,
    max_tokens: 20,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: imageBase64,
            },
          },
          { type: "text", text: VISION_PROMPT },
        ],
      },
    ],
  });

  const block = message.content.find((b) => b.type === "text");
  const text = block && block.type === "text" ? block.text.trim() : "";
  if (!text) return "other";
  return normalizeLabel(text);
}

/**
 * Label a single frame using the configured vision provider.
 * Returns "other" on any failure or missing API key.
 */
async function labelOneFrame(framePath: string, provider: string): Promise<ShotTypeLabel> {
  try {
    const buf = await readFile(framePath);
    const base64 = buf.toString("base64");

    if (provider === ANALYSIS_PROVIDER_OPENAI) {
      return await labelFrameWithOpenAI(base64);
    }
    return await labelFrameWithAnthropic(base64);
  } catch {
    return "other";
  }
}

export interface LabelKeyframesOptions {
  /** Skip vision and label all as "other" (e.g. when no API key). */
  skipVision?: boolean;
}

/**
 * For each keyframe, call the vision API to get a shot-type label (person / screen / other).
 * Uses ANALYSIS_PROVIDER and OPENAI_API_KEY or ANTHROPIC_API_KEY.
 * If vision is disabled or fails for a frame, that frame gets label "other".
 */
export async function labelKeyframes(
  frames: CandidateFrame[],
  options?: LabelKeyframesOptions
): Promise<LabeledFrame[]> {
  if (!frames.length) return [];

  if (options?.skipVision) {
    return frames.map((f) => ({ ...f, label: "other" as ShotTypeLabel }));
  }

  const rawProvider = (process.env.ANALYSIS_PROVIDER ?? DEFAULT_PROVIDER).toLowerCase().trim();
  const provider = rawProvider === ANALYSIS_PROVIDER_OPENAI ? ANALYSIS_PROVIDER_OPENAI : ANALYSIS_PROVIDER_ANTHROPIC;

  const hasKey =
    provider === ANALYSIS_PROVIDER_OPENAI
      ? Boolean(process.env.OPENAI_API_KEY?.trim())
      : Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  if (!hasKey) {
    return frames.map((f) => ({ ...f, label: "other" as ShotTypeLabel }));
  }

  const results: LabeledFrame[] = [];

  for (const frame of frames) {
    const label = await labelOneFrame(frame.path, provider);
    results.push({ ...frame, label });
  }

  return results;
}
