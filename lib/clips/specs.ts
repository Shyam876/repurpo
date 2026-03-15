/**
 * Clip spec derivation: from chapters + moments + job config → list of clip specs.
 * Day 7 Task 2 — see docs/day7_tasks.md.
 */
import type { ChapterItem, MomentItem } from "../job-output-types";

export interface ClipSpec {
  startTime: number;
  endTime: number;
  platform: string;
  source: "chapter" | "moment";
  label?: string;
}

/** Max duration per platform (seconds). */
const MAX_DURATION_BY_PLATFORM: Record<string, number> = {
  youtube: 60,
  tiktok: 60,
  instagram_reels: 60,
  linkedin: 120,
};

const DEFAULT_MAX_DURATION = 60;

/**
 * Cap duration to max and ensure valid range.
 */
function capDuration(start: number, end: number, maxDuration: number): { start: number; end: number } {
  const duration = Math.min(end - start, maxDuration);
  return { start, end: start + duration };
}

/**
 * Build clip specs from chapters and moments for the given platforms.
 * Strategy: one clip per moment (hooks, insights) first; then one per chapter if desired.
 * Each clip is capped to platform max duration (e.g. 60s for Shorts/Reels/TikTok, 120s for LinkedIn).
 */
export function buildClipSpecs(
  chapters: ChapterItem[],
  moments: MomentItem[],
  platforms: string[],
  options?: { includeChapters?: boolean }
): ClipSpec[] {
  const includeChapters = options?.includeChapters !== false;
  const specs: ClipSpec[] = [];
  const seen = new Set<string>();

  function addKey(start: number, end: number): string {
    return `${start.toFixed(1)}-${end.toFixed(1)}`;
  }

  // Prefer moments (hooks, key insights) — one clip per moment per platform
  for (const moment of moments) {
    const start = Math.max(0, moment.start);
    const end = Math.max(start, moment.end);
    if (end <= start) continue;
    const key = addKey(start, end);
    if (seen.has(key)) continue;
    const maxDur = MAX_DURATION_BY_PLATFORM[moment.type === "cta" ? "linkedin" : "tiktok"] ?? DEFAULT_MAX_DURATION;
    const { start: s, end: e } = capDuration(start, end, maxDur);
    for (const platform of platforms) {
      const platformMax = MAX_DURATION_BY_PLATFORM[platform] ?? DEFAULT_MAX_DURATION;
      const { end: cappedEnd } = capDuration(s, e, platformMax);
      specs.push({
        startTime: s,
        endTime: cappedEnd,
        platform,
        source: "moment",
        label: moment.label ?? moment.reason,
      });
    }
    seen.add(key);
  }

  // Optionally add one clip per chapter (if not already covered by a moment)
  if (includeChapters) {
    for (const chapter of chapters) {
      const start = Math.max(0, chapter.start);
      const end = Math.max(start, chapter.end);
      if (end <= start) continue;
      const key = addKey(start, end);
      if (seen.has(key)) continue;
      for (const platform of platforms) {
        const maxDur = MAX_DURATION_BY_PLATFORM[platform] ?? DEFAULT_MAX_DURATION;
        const { start: s, end: e } = capDuration(start, end, maxDur);
        specs.push({
          startTime: s,
          endTime: e,
          platform,
          source: "chapter",
          label: chapter.title,
        });
      }
      seen.add(key);
    }
  }

  return specs;
}
