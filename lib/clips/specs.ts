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

/** Min duration for engagement (seconds). Clips shorter than this are dropped or expanded. */
const MIN_DURATION = 10;

/** Max duration per platform (seconds). Short-form kept to 30s for engagement; LinkedIn allows longer. */
const MAX_DURATION_BY_PLATFORM: Record<string, number> = {
  youtube: 30,
  tiktok: 30,
  instagram_reels: 30,
  linkedin: 120,
};

const DEFAULT_MAX_DURATION = 30;

/**
 * Cap duration to [minDuration, maxDuration] and ensure valid range.
 */
function capDuration(
  start: number,
  end: number,
  maxDuration: number,
  minDuration: number = MIN_DURATION
): { start: number; end: number } | null {
  let duration = end - start;
  if (duration < minDuration) return null;
  duration = Math.min(duration, maxDuration);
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

  // Prefer moments (hooks, key insights) — one clip per moment per platform; skip if too short
  for (const moment of moments) {
    const start = Math.max(0, moment.start);
    const end = Math.max(start, moment.end);
    if (end <= start) continue;
    const maxDur = MAX_DURATION_BY_PLATFORM[moment.type === "cta" ? "linkedin" : "tiktok"] ?? DEFAULT_MAX_DURATION;
    const capped = capDuration(start, end, maxDur);
    if (!capped) continue;
    const { start: s, end: e } = capped;
    const key = addKey(s, e);
    if (seen.has(key)) continue;
    for (const platform of platforms) {
      const platformMax = MAX_DURATION_BY_PLATFORM[platform] ?? DEFAULT_MAX_DURATION;
      const platformCapped = capDuration(s, e, platformMax);
      if (!platformCapped) continue;
      const { end: cappedEnd } = platformCapped;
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

  // Optionally add one clip per chapter (if not already covered by a moment); skip if too short
  if (includeChapters) {
    for (const chapter of chapters) {
      const start = Math.max(0, chapter.start);
      const end = Math.max(start, chapter.end);
      if (end <= start) continue;
      const key = addKey(start, end);
      if (seen.has(key)) continue;
      for (const platform of platforms) {
        const maxDur = MAX_DURATION_BY_PLATFORM[platform] ?? DEFAULT_MAX_DURATION;
        const capped = capDuration(start, end, maxDur);
        if (!capped) continue;
        const { start: s, end: e } = capped;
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
