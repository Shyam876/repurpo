/**
 * LLM-based copy generation: titles, descriptions, tags/hashtags per platform.
 * Day 6 Task 4 — see docs/day6_tasks.md.
 * Uses same ANALYSIS_PROVIDER (anthropic | openai) as lib/analysis/analyze.
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { CopyPayload } from "../job-output-types";
import type { TranscriptPayload, AnalysisChaptersPayload } from "../job-output-types";

const ANALYSIS_PROVIDER_ANTHROPIC = "anthropic";
const ANALYSIS_PROVIDER_OPENAI = "openai";
const DEFAULT_PROVIDER = ANALYSIS_PROVIDER_ANTHROPIC;

const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-20250514";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

const PLATFORM_NAMES: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram_reels: "Instagram Reels",
  linkedin: "LinkedIn",
};

function buildContext(
  transcript: TranscriptPayload,
  chapters: AnalysisChaptersPayload
): string {
  const transcriptPreview = transcript.segments
    .slice(0, 50)
    .map((s) => `[${s.start.toFixed(1)}s] ${(s.text ?? "").trim()}`)
    .join("\n");
  const chapterList = chapters.chapters
    .map((c) => `- ${c.start}s–${c.end}s: ${c.title}`)
    .join("\n");
  return `Transcript (first 50 segments):\n${transcriptPreview}\n\nChapters:\n${chapterList}`;
}

const SYSTEM_PROMPT = `You are a video content strategist. Given a transcript and chapters, you produce platform-specific copy as JSON only (no markdown, no explanation).

Output a single JSON object with exactly these keys (omit optional keys if not applicable for the platform):
- "titles": array of 3–5 title variants (curiosity, benefit, number/list, question styles). Respect platform limits: YouTube ~60 chars display; others shorter for social.
- "descriptionLong": string (for YouTube: summary, chapters list placeholder, CTA).
- "descriptionShort": string (for social posts: 1–2 sentences).
- "tags": array of strings (YouTube tags, SEO keywords; 500 chars total max for YouTube).
- "hashtags": array of strings (Instagram/TikTok/LinkedIn; platform-appropriate count: Instagram 5–15, TikTok 3–5, LinkedIn 3–5).

Platform rules:
- YouTube: titles 60 chars or less for display; descriptionLong can include "Chapters:" and timestamps placeholder; tags broad + long-tail.
- TikTok: short punchy titles; hashtags trending + niche; descriptionShort hook-style.
- Instagram Reels: similar to TikTok; hashtags 5–15.
- LinkedIn: professional tone; no casual slang; hashtags 3–5 professional.`;

function extractJsonFromResponse(text: string): string {
  const trimmed = text.trim();
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    return codeBlockMatch[1].trim();
  }
  return trimmed;
}

function parseCopyPayload(parsed: unknown): CopyPayload {
  const obj = parsed as Record<string, unknown>;
  if (!obj || typeof obj !== "object") {
    throw new Error("LLM copy response is not an object");
  }
  const titles = Array.isArray(obj.titles)
    ? (obj.titles as unknown[]).map((t) => String(t ?? "")).filter(Boolean)
    : [];
  if (!titles.length) {
    throw new Error("LLM copy response must include at least one title");
  }
  return {
    titles,
    descriptionLong:
      obj.descriptionLong != null ? String(obj.descriptionLong) : undefined,
    descriptionShort:
      obj.descriptionShort != null ? String(obj.descriptionShort) : undefined,
    tags: Array.isArray(obj.tags)
      ? (obj.tags as unknown[]).map((t) => String(t ?? "")).filter(Boolean)
      : undefined,
    hashtags: Array.isArray(obj.hashtags)
      ? (obj.hashtags as unknown[])
          .map((h) => String(h ?? "").replace(/^#?/, ""))
          .filter(Boolean)
      : undefined,
  };
}

async function generateWithAnthropic(
  platform: string,
  userContent: string
): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Required for copy generation when ANALYSIS_PROVIDER=anthropic."
    );
  }
  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_ANALYSIS_MODEL ?? ANTHROPIC_DEFAULT_MODEL;
  const message = await client.messages.create({
    model,
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userContent }],
  });
  const block = message.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") {
    throw new Error("Claude returned no text content");
  }
  return block.text;
}

async function generateWithOpenAI(
  _platform: string,
  userContent: string
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not set. Required for copy generation when ANALYSIS_PROVIDER=openai."
    );
  }
  const openai = new OpenAI({ apiKey });
  const model = process.env.OPENAI_ANALYSIS_MODEL ?? OPENAI_DEFAULT_MODEL;
  const completion = await openai.chat.completions.create({
    model,
    max_tokens: 2048,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userContent },
    ],
  });
  const content = completion.choices[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI returned no text content");
  }
  return content;
}

/**
 * Generate copy (titles, descriptions, tags, hashtags) for one platform.
 * Uses ANALYSIS_PROVIDER env (anthropic | openai).
 */
export async function generateCopyForPlatform(
  transcript: TranscriptPayload,
  chapters: AnalysisChaptersPayload,
  platform: string
): Promise<CopyPayload> {
  const rawProvider = (
    process.env.ANALYSIS_PROVIDER ?? DEFAULT_PROVIDER
  ).toLowerCase().trim();
  const provider =
    rawProvider === ANALYSIS_PROVIDER_OPENAI
      ? ANALYSIS_PROVIDER_OPENAI
      : ANALYSIS_PROVIDER_ANTHROPIC;

  const platformLabel = PLATFORM_NAMES[platform] ?? platform;
  const context = buildContext(transcript, chapters);
  const userContent = `Platform: ${platformLabel}\n\n${context}\n\nProduce copy as a single JSON object (titles, descriptionLong, descriptionShort, tags, hashtags as appropriate for ${platformLabel}).`;

  const raw =
    provider === ANALYSIS_PROVIDER_OPENAI
      ? await generateWithOpenAI(platform, userContent)
      : await generateWithAnthropic(platform, userContent);

  const jsonStr = extractJsonFromResponse(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error(
      `Failed to parse copy response as JSON: ${(e as Error).message}`
    );
  }

  return parseCopyPayload(parsed);
}
