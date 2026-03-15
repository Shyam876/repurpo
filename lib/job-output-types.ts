/**
 * JobOutput types and payload contracts for Repurpo MVP.
 * Single source of truth for outputType values and JSON payload shapes.
 * See docs/day5_tasks.md (Day 5), docs/day6_tasks.md (Day 6), docs/BUILD_SPEC.md.
 */

// ---------------------------------------------------------------------------
// Canonical outputType values (use these when reading/writing JobOutput)
// ---------------------------------------------------------------------------

/** Job-level analysis outputs (Day 5); use platform = "" */
export const OUTPUT_TYPE_TRANSCRIPT = "transcript" as const;
export const OUTPUT_TYPE_ANALYSIS_CHAPTERS = "analysis_chapters" as const;
export const OUTPUT_TYPE_ANALYSIS_MOMENTS = "analysis_moments" as const;

/** Generate-phase outputs (Day 6+); may be per-platform */
export const OUTPUT_TYPE_COPY = "copy" as const;
export const OUTPUT_TYPE_CAPTIONS = "captions" as const;
export const OUTPUT_TYPE_CLIPS = "clips" as const;
export const OUTPUT_TYPE_THUMBNAILS = "thumbnails" as const;
export const OUTPUT_TYPE_POSTERS = "posters" as const;
export const OUTPUT_TYPE_EDIT_SUGGESTIONS = "edit_suggestions" as const;

export const JOB_OUTPUT_TYPES = [
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_CAPTIONS,
  OUTPUT_TYPE_CLIPS,
  OUTPUT_TYPE_THUMBNAILS,
  OUTPUT_TYPE_POSTERS,
  OUTPUT_TYPE_EDIT_SUGGESTIONS,
] as const;

export type JobOutputType = (typeof JOB_OUTPUT_TYPES)[number];

/** Use for job-level outputs (transcript, analysis_chapters, analysis_moments) when upserting */
export const PLATFORM_JOB_LEVEL = "";

// ---------------------------------------------------------------------------
// Payload shapes (Day 5 — ingest & analyze)
// ---------------------------------------------------------------------------

/** One segment of the transcript; times in seconds */
export interface TranscriptSegment {
  id?: string;
  /** Start time in seconds */
  start: number;
  /** End time in seconds */
  end: number;
  text: string;
}

/** Payload for outputType = "transcript" */
export interface TranscriptPayload {
  segments: TranscriptSegment[];
  language?: string;
}

/** One chapter; times in seconds */
export interface ChapterItem {
  id?: string;
  start: number;
  end: number;
  title: string;
  summary?: string;
}

/** Payload for outputType = "analysis_chapters" */
export interface AnalysisChaptersPayload {
  chapters: ChapterItem[];
}

/** One highlight moment; times in seconds */
export interface MomentItem {
  id?: string;
  start: number;
  end: number;
  /** e.g. "hook" | "insight" | "story" | "cta" */
  type?: string;
  /** Short label/title */
  label?: string;
  /** Why this was picked */
  reason?: string;
}

/** Payload for outputType = "analysis_moments" */
export interface AnalysisMomentsPayload {
  moments: MomentItem[];
}

// ---------------------------------------------------------------------------
// Payload shapes (Day 6 — copy & captions)
// ---------------------------------------------------------------------------

/** Payload for outputType = "copy" (per platform). */
export interface CopyPayload {
  /** 3–5 title variants */
  titles: string[];
  /** Long description (e.g. YouTube) */
  descriptionLong?: string;
  /** Short description (e.g. social post) */
  descriptionShort?: string;
  /** YouTube tags, keywords */
  tags?: string[];
  /** Instagram/TikTok/LinkedIn hashtags */
  hashtags?: string[];
}

/** Payload for outputType = "captions" (main video; platform = ""). */
export interface CaptionsPayload {
  /** S3 key for the SRT file, e.g. jobs/{jobId}/outputs/captions/main.srt */
  srtStorageKey: string;
}

// ---------------------------------------------------------------------------
// Payload shapes (Day 7 — clips)
// ---------------------------------------------------------------------------

/** One clip in the clips output; video + optional SRT + optional hook. */
export interface ClipItem {
  /** S3 key for the trimmed clip video, e.g. jobs/{jobId}/outputs/clips/0.mp4 */
  videoStorageKey: string;
  /** S3 key for this clip's SRT (optional) */
  srtStorageKey?: string;
  /** Optional hook text (e.g. first line for Reels/TikTok) */
  hook?: string;
  /** Target platform: youtube | tiktok | instagram_reels | linkedin */
  platform: string;
  /** In-point in seconds (source video) */
  startTime: number;
  /** Out-point in seconds (source video) */
  endTime: number;
  /** Source of clip: "chapter" | "moment" (optional) */
  source?: string;
  /** Label/title from chapter or moment (optional) */
  label?: string;
}

/** Payload for outputType = "clips" (job-level; platform = ""). */
export interface ClipsPayload {
  clips: ClipItem[];
}

// ---------------------------------------------------------------------------
// Payload shapes (Day 8 — thumbnails & posters)
// ---------------------------------------------------------------------------

/** One thumbnail concept; S3 key + headline used for overlay. */
export interface ThumbnailItem {
  /** S3 key, e.g. jobs/{jobId}/outputs/thumbnails/0.png */
  imageStorageKey: string;
  /** Text overlay used (short, punchy) */
  headline: string;
  /** Optional variant/style for UI (e.g. curiosity | benefit | number) */
  variant?: string;
}

/** Payload for outputType = "thumbnails" (job-level; platform = ""). */
export interface ThumbnailsPayload {
  concepts: ThumbnailItem[];
}

/** One poster per platform. */
export interface PosterItem {
  /** S3 key, e.g. jobs/{jobId}/outputs/posters/youtube.png */
  imageStorageKey: string;
  /** Platform: youtube | instagram_reels | linkedin | etc. */
  platform: string;
  /** Main headline (from title or LLM) */
  headline: string;
  /** Optional CTA (e.g. "Watch now", "Link in bio") */
  cta?: string;
}

/** Payload for outputType = "posters" (job-level; platform = ""). */
export interface PostersPayload {
  posters: PosterItem[];
}

// ---------------------------------------------------------------------------
// Union for type-safe payload access by outputType
// ---------------------------------------------------------------------------

export type JobOutputPayload =
  | { outputType: typeof OUTPUT_TYPE_TRANSCRIPT; payload: TranscriptPayload }
  | { outputType: typeof OUTPUT_TYPE_ANALYSIS_CHAPTERS; payload: AnalysisChaptersPayload }
  | { outputType: typeof OUTPUT_TYPE_ANALYSIS_MOMENTS; payload: AnalysisMomentsPayload }
  | { outputType: typeof OUTPUT_TYPE_COPY; payload: CopyPayload }
  | { outputType: typeof OUTPUT_TYPE_CAPTIONS; payload: CaptionsPayload }
  | { outputType: typeof OUTPUT_TYPE_CLIPS; payload: ClipsPayload }
  | { outputType: typeof OUTPUT_TYPE_THUMBNAILS; payload: ThumbnailsPayload }
  | { outputType: typeof OUTPUT_TYPE_POSTERS; payload: PostersPayload }
  | { outputType: typeof OUTPUT_TYPE_EDIT_SUGGESTIONS; payload: unknown };
