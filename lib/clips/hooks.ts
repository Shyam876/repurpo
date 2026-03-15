/**
 * Optional hook text for clips (e.g. first line for Reels/TikTok).
 * Day 7 Task 6 — stub for now; can be replaced with LLM call later.
 */
import type { TranscriptSegment } from "../job-output-types";

/**
 * Generate a short hook line for a clip. Stub: returns empty string.
 * Later: call LLM with transcriptSlice + platform to produce a one-liner.
 */
export async function generateHookForClip(
  _transcriptSlice: TranscriptSegment[],
  _platform: string,
  _label?: string
): Promise<string> {
  return "";
}
