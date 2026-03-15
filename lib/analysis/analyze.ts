/**
 * LLM-based analysis: chapters and highlight moments from a transcript.
 * Supports Anthropic (Claude) or OpenAI (ChatGPT) via ANALYSIS_PROVIDER env.
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { TranscriptPayload } from "../job-output-types";
import type { ChapterItem, MomentItem } from "../job-output-types";

export interface AnalysisResult {
  chapters: Array<{
    start: number;
    end: number;
    title: string;
    summary?: string;
  }>;
  moments: Array<{
    start: number;
    end: number;
    type?: string;
    label?: string;
    reason?: string;
  }>;
}

const ANALYSIS_PROVIDER_ANTHROPIC = "anthropic";
const ANALYSIS_PROVIDER_OPENAI = "openai";
const DEFAULT_PROVIDER = ANALYSIS_PROVIDER_ANTHROPIC;

const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-20250514";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

function buildTranscriptText(transcript: TranscriptPayload): string {
  return transcript.segments
    .map(
      (s) =>
        `[${s.start.toFixed(1)}s - ${s.end.toFixed(1)}s] ${(s.text ?? "").trim()}`
    )
    .join("\n");
}

const SYSTEM_PROMPT = `You are a video content analyst. Given a transcript with timestamps (in seconds), you produce two structured outputs:

1. **Chapters**: Logical sections of the video. Each chapter has start (seconds), end (seconds), title (short), and optional summary (1-2 sentences). Prefer segments at least 10 seconds long so they can form engaging clips.
2. **Moments**: Highlight/clip-worthy moments (hooks, key insights, punchlines, calls-to-action). Each has start, end, optional type (e.g. "hook", "insight", "story", "cta"), optional label (short title), optional reason (why it's a good moment). Each moment should be at least 10 seconds long when possible (end - start >= 10) so clips stay engaging; avoid very short 2–5 second fragments.

Respond with a single JSON object only, no markdown or explanation, with exactly two keys: "chapters" and "moments". All times must be numbers in seconds. Example shape:
{"chapters":[{"start":0,"end":120,"title":"Intro","summary":"..."}],"moments":[{"start":45,"end":60,"type":"hook","label":"Opening hook","reason":"Strong attention grab"}]}`;

function extractJsonFromResponse(text: string): string {
  const trimmed = text.trim();
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    return codeBlockMatch[1].trim();
  }
  return trimmed;
}

function parseChaptersAndMoments(parsed: unknown): AnalysisResult {
  const obj = parsed as { chapters?: unknown[]; moments?: unknown[] };
  if (
    !obj ||
    typeof obj !== "object" ||
    !("chapters" in obj) ||
    !("moments" in obj)
  ) {
    throw new Error(
      "LLM response missing chapters or moments. Expected { chapters: [...], moments: [...] }"
    );
  }
  const chapters: ChapterItem[] = (Array.isArray(obj.chapters) ? obj.chapters : []).map((c) => {
    const item = c as Record<string, unknown>;
    return {
      start: Number(item.start) || 0,
      end: Number(item.end) || 0,
      title: String(item.title ?? ""),
      summary: item.summary != null ? String(item.summary) : undefined,
    };
  });
  const moments: MomentItem[] = (Array.isArray(obj.moments) ? obj.moments : []).map((m) => {
    const item = m as Record<string, unknown>;
    return {
      start: Number(item.start) || 0,
      end: Number(item.end) || 0,
      type: item.type != null ? String(item.type) : undefined,
      label: item.label != null ? String(item.label) : undefined,
      reason: item.reason != null ? String(item.reason) : undefined,
    };
  });
  return { chapters, moments };
}

async function analyzeWithAnthropic(userContent: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Required for chapters/moments analysis when ANALYSIS_PROVIDER=anthropic."
    );
  }
  const client = new Anthropic({ apiKey });
  const model = process.env.ANTHROPIC_ANALYSIS_MODEL ?? ANTHROPIC_DEFAULT_MODEL;
  const message = await client.messages.create({
    model,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userContent }],
  });
  const block = message.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") {
    throw new Error("Claude returned no text content");
  }
  return block.text;
}

async function analyzeWithOpenAI(userContent: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not set. Required for chapters/moments analysis when ANALYSIS_PROVIDER=openai."
    );
  }
  const openai = new OpenAI({ apiKey });
  const model = process.env.OPENAI_ANALYSIS_MODEL ?? OPENAI_DEFAULT_MODEL;
  const completion = await openai.chat.completions.create({
    model,
    max_tokens: 4096,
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
 * Derive chapters and highlight moments from a normalized transcript.
 * Uses ANALYSIS_PROVIDER (anthropic | openai); default is anthropic.
 * Requires ANTHROPIC_API_KEY for anthropic, OPENAI_API_KEY for openai.
 */
export async function analyzeTranscriptForStructure(
  transcript: TranscriptPayload
): Promise<AnalysisResult> {
  const rawProvider = (process.env.ANALYSIS_PROVIDER ?? DEFAULT_PROVIDER).toLowerCase().trim();
  const provider = rawProvider === ANALYSIS_PROVIDER_OPENAI ? ANALYSIS_PROVIDER_OPENAI : ANALYSIS_PROVIDER_ANTHROPIC;

  const transcriptText = buildTranscriptText(transcript);
  const userContent = `Transcript with timestamps [start - end] in seconds:\n\n${transcriptText}`;

  const raw =
    provider === ANALYSIS_PROVIDER_OPENAI
      ? await analyzeWithOpenAI(userContent)
      : await analyzeWithAnthropic(userContent);

  const jsonStr = extractJsonFromResponse(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error(
      `Failed to parse analysis response as JSON: ${(e as Error).message}`
    );
  }

  return parseChaptersAndMoments(parsed);
}
