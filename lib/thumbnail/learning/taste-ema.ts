/**
 * Blueprint §18 + gap notes: default EMA α = 0.25 (`THUMBNAIL_TASTE_EMA_ALPHA`).
 * Archetype confidence step updates when confidence < 0.85 (±0.05 / −0.03).
 */
export const ARCHETYPE_CONFIDENCE_MATCH_DELTA = 0.05;
export const ARCHETYPE_CONFIDENCE_MISMATCH_DELTA = 0.03;
export const ARCHETYPE_CONFIDENCE_STEP_MAX = 0.85;

export function getTasteEmaAlpha(): number {
  const raw = process.env.THUMBNAIL_TASTE_EMA_ALPHA?.trim();
  const n = raw != null && raw !== "" ? Number(raw) : 0.25;
  if (!Number.isFinite(n) || n <= 0 || n > 1) return 0.25;
  return n;
}
