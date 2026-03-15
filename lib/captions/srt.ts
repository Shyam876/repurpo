/**
 * SRT caption generation from transcript segments.
 * Day 6 Task 3 — see docs/day6_tasks.md.
 */
import type { TranscriptSegment } from "../job-output-types";

/**
 * Format seconds as SRT timestamp: HH:MM:SS,mmm
 */
function secondsToSrtTime(seconds: number): string {
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSecs = Math.floor(totalMs / 1000);
  const s = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const m = totalMins % 60;
  const h = Math.floor(totalMins / 60);
  const pad = (n: number, len = 2) => n.toString().padStart(len, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/**
 * Convert transcript segments to SRT file content (UTF-8 string).
 * Each segment becomes one subtitle block; long text is kept as one block (MVP).
 */
export function transcriptToSrt(segments: TranscriptSegment[]): string {
  if (!segments.length) {
    return "";
  }

  const blocks: string[] = [];
  segments.forEach((seg, i) => {
    const start = secondsToSrtTime(seg.start);
    const end = secondsToSrtTime(seg.end);
    const text = (seg.text ?? "").trim().replace(/\r\n|\r/g, "\n");
    blocks.push(`${i + 1}\n${start} --> ${end}\n${text}\n`);
  });

  return blocks.join("\n");
}

/**
 * Build SRT for a segment of the video (in/out range). Filters segments overlapping
 * [segmentStartSeconds, segmentEndSeconds], crops to that window, and shifts
 * timestamps so the first cue starts at 0. Used for per-clip captions.
 */
export function transcriptSegmentsToSrtForSegment(
  segments: TranscriptSegment[],
  segmentStartSeconds: number,
  segmentEndSeconds: number
): string {
  const overlap: Array<{ start: number; end: number; text: string }> = [];
  for (const seg of segments) {
    const segStart = seg.start;
    const segEnd = seg.end;
    if (segEnd <= segmentStartSeconds || segStart >= segmentEndSeconds) continue;
    const start = Math.max(segStart, segmentStartSeconds);
    const end = Math.min(segEnd, segmentEndSeconds);
    if (end <= start) continue;
    overlap.push({
      start: start - segmentStartSeconds,
      end: end - segmentStartSeconds,
      text: (seg.text ?? "").trim().replace(/\r\n|\r/g, "\n"),
    });
  }
  if (!overlap.length) return "";

  const blocks: string[] = [];
  overlap.forEach((seg, i) => {
    const start = secondsToSrtTime(seg.start);
    const end = secondsToSrtTime(seg.end);
    blocks.push(`${i + 1}\n${start} --> ${end}\n${seg.text}\n`);
  });
  return blocks.join("\n");
}
