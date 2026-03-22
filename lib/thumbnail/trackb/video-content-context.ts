import { prisma } from "@/lib/db";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_TRANSCRIPT,
  PLATFORM_JOB_LEVEL,
  type AnalysisChaptersPayload,
  type AnalysisMomentsPayload,
  type CopyPayload,
  type TranscriptPayload,
} from "@/lib/job-output-types";
import type { ThumbnailEmotionTarget } from "../contracts/ThumbnailBrief";

export interface VideoContentContext {
  topTitle: string | null;
  topicTags: string[];
  chapterTitles: string[];
  keyMoments: { timestampMs: number; description: string }[];
  detectedEmotionRaw: string | null;
  emotionTarget: ThumbnailEmotionTarget;
  generatedDescription: string | null;
}

function mapEmotionString(raw: string | null): ThumbnailEmotionTarget {
  if (!raw || !raw.trim()) return "curiosity";
  const t = raw.toLowerCase();
  if (/(shock|surprise|wow)/.test(t)) return "shock";
  if (/(warm|cozy|friendly)/.test(t)) return "warmth";
  if (/(hype|energy|excited)/.test(t)) return "hype";
  if (/(authority|expert|professional)/.test(t)) return "authority";
  if (/(curious|mystery|question)/.test(t)) return "curiosity";
  return "curiosity";
}

function extractTopicTagsFromCopy(copy: CopyPayload | null, transcript: TranscriptPayload | null): string[] {
  const fromTags = copy?.tags?.filter((x) => typeof x === "string" && x.trim().length >= 2).slice(0, 16) ?? [];
  if (fromTags.length) return fromTags;
  const text = transcript?.segments?.map((s) => s.text).join(" ") ?? "";
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/g)
        .filter((w) => w.length >= 4)
        .slice(0, 12)
    )
  );
}

/**
 * Loads transcript, copy, chapters, moments for a project and maps to VideoContentContext (blueprint Appendix G).
 */
export async function loadVideoContentContext(projectId: string): Promise<VideoContentContext> {
  const jobs = await prisma.job.findMany({
    where: { projectId, parentJobId: null },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { id: true },
  });
  const jobIds = jobs.map((j) => j.id);
  if (jobIds.length === 0) {
    return {
      topTitle: null,
      topicTags: [],
      chapterTitles: [],
      keyMoments: [],
      detectedEmotionRaw: null,
      emotionTarget: "curiosity",
      generatedDescription: null,
    };
  }

  const outputs = await prisma.jobOutput.findMany({
    where: {
      jobId: { in: jobIds },
      platform: PLATFORM_JOB_LEVEL,
      outputType: { in: [OUTPUT_TYPE_TRANSCRIPT, OUTPUT_TYPE_COPY, OUTPUT_TYPE_ANALYSIS_CHAPTERS, OUTPUT_TYPE_ANALYSIS_MOMENTS] },
    },
  });

  let transcript: TranscriptPayload | null = null;
  let copy: CopyPayload | null = null;
  let chapters: AnalysisChaptersPayload | null = null;
  let moments: AnalysisMomentsPayload | null = null;

  for (const o of outputs) {
    if (o.outputType === OUTPUT_TYPE_TRANSCRIPT && !transcript) {
      transcript = o.payload as unknown as TranscriptPayload;
    }
    if (o.outputType === OUTPUT_TYPE_COPY && !copy) {
      copy = o.payload as unknown as CopyPayload;
    }
    if (o.outputType === OUTPUT_TYPE_ANALYSIS_CHAPTERS && !chapters) {
      chapters = o.payload as unknown as AnalysisChaptersPayload;
    }
    if (o.outputType === OUTPUT_TYPE_ANALYSIS_MOMENTS && !moments) {
      moments = o.payload as unknown as AnalysisMomentsPayload;
    }
  }

  const titles = copy?.titles?.filter((t) => typeof t === "string" && t.trim().length > 0) ?? [];
  const topTitle = titles[0]?.trim() ?? null;

  const chapterTitles = (chapters?.chapters ?? [])
    .map((c) => c.title?.trim())
    .filter((t): t is string => Boolean(t));

  const keyMoments = (moments?.moments ?? []).map((m) => ({
    timestampMs: Math.round(((Number(m.start) + Number(m.end)) / 2) * 1000),
    description: (m.label ?? m.reason ?? "").trim() || "moment",
  }));

  const detectedEmotionRaw =
    (copy as { detectedEmotion?: string } | null)?.detectedEmotion?.trim() ??
    (transcript as { emotion?: string } | null)?.emotion?.trim() ??
    null;

  return {
    topTitle,
    topicTags: extractTopicTagsFromCopy(copy, transcript),
    chapterTitles,
    keyMoments,
    detectedEmotionRaw,
    emotionTarget: mapEmotionString(detectedEmotionRaw),
    generatedDescription: copy?.descriptionLong?.trim() ?? copy?.descriptionShort?.trim() ?? null,
  };
}

export function snapshotContentContext(ctx: VideoContentContext): Record<string, unknown> {
  return {
    topTitle: ctx.topTitle,
    topicTags: ctx.topicTags,
    chapterTitles: ctx.chapterTitles,
    keyMoments: ctx.keyMoments.slice(0, 20),
    detectedEmotionRaw: ctx.detectedEmotionRaw,
    emotionTarget: ctx.emotionTarget,
  };
}
