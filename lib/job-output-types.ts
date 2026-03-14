/**
 * JobOutput types and payload contracts for Repurpo MVP.
 * Single source of truth for outputType values and JSON payload shapes.
 * See docs/day5_tasks.md (Day 5) and docs/BUILD_SPEC.md.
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
// Union for type-safe payload access by outputType
// ---------------------------------------------------------------------------

export type JobOutputPayload =
  | { outputType: typeof OUTPUT_TYPE_TRANSCRIPT; payload: TranscriptPayload }
  | { outputType: typeof OUTPUT_TYPE_ANALYSIS_CHAPTERS; payload: AnalysisChaptersPayload }
  | { outputType: typeof OUTPUT_TYPE_ANALYSIS_MOMENTS; payload: AnalysisMomentsPayload }
  | { outputType: typeof OUTPUT_TYPE_COPY; payload: unknown }
  | { outputType: typeof OUTPUT_TYPE_CAPTIONS; payload: unknown }
  | { outputType: typeof OUTPUT_TYPE_CLIPS; payload: unknown }
  | { outputType: typeof OUTPUT_TYPE_THUMBNAILS; payload: unknown }
  | { outputType: typeof OUTPUT_TYPE_POSTERS; payload: unknown }
  | { outputType: typeof OUTPUT_TYPE_EDIT_SUGGESTIONS; payload: unknown };
