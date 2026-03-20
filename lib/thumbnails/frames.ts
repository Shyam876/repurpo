/**
 * Multi-frame extraction and diversity selection for thumbnails/posters.
 * Priority 1 — see docs/THUMBNAIL_IMAGE_VISION.md.
 * Replaces single "frame at 10%" with a set of diverse keyframes.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import sharp from "sharp";
import { extractFrame } from "./ffmpeg";

const execFileAsync = promisify(execFile);

function getFfmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

/** One candidate frame: timestamp and path to PNG. */
export interface CandidateFrame {
  timeSeconds: number;
  path: string;
}

export interface ExtractCandidateFramesOptions {
  /** Sample one frame every N seconds (default 5). */
  intervalSeconds?: number;
  /** Chapter boundaries: sample 1–2 frames per chapter. */
  chapters?: Array<{ start: number; end: number }>;
  /** Frames per chapter when chapters provided (1 or 2; default 2). */
  framesPerChapter?: number;
  /** If true, use FFmpeg scene detection and add one frame per scene (optional). */
  useSceneDetection?: boolean;
  /** Output directory for extracted frames (caller provides temp dir). */
  outputDir: string;
  /** If set, extract frames at this width (faster); omit for full resolution. */
  maxWidth?: number;
}

const DEFAULT_INTERVAL_SECONDS = 5;
const DEFAULT_FRAMES_PER_CHAPTER = 2;

/**
 * Get timestamps (seconds) where scene changes occur via FFmpeg scene filter.
 * Optional: used when useSceneDetection is true.
 */
export async function getSceneChangeTimes(sourcePath: string, threshold = 0.3): Promise<number[]> {
  const ffmpegPath = getFfmpegPath();
  const safeThreshold = Number.isFinite(threshold) ? Math.max(0.05, Math.min(0.95, threshold)) : 0.3;
  // Scale to 320px width for faster decode; select='gt(scene,X)' triggers on scene change; showinfo prints pts_time to stderr
  const args = [
    "-i",
    sourcePath,
    "-vf",
    `scale=320:-1,select='gt(scene,${safeThreshold})',showinfo`,
    "-f",
    "null",
    "-",
  ];

  try {
    const { stderr } = await execFileAsync(ffmpegPath, args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    const times: number[] = [];
    const re = /pts_time=([\d.]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stderr)) !== null) {
      const t = parseFloat(m[1]!);
      if (Number.isFinite(t) && t >= 0) times.push(t);
    }
    return Array.from(new Set(times)).sort((a, b) => a - b);
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    if (code === "ENOENT") {
      throw new Error("ffmpeg not found. Set FFMPEG_PATH in .env if needed.");
    }
    return [];
  }
}

/**
 * Collect all timestamps we want to sample: interval-based, chapter-based, and optionally scene-based.
 * Dedupe within 0.5s and sort.
 */
function collectSampleTimes(
  durationSeconds: number,
  options: ExtractCandidateFramesOptions
): number[] {
  const intervalSeconds = options.intervalSeconds ?? DEFAULT_INTERVAL_SECONDS;
  const framesPerChapter = options.framesPerChapter ?? DEFAULT_FRAMES_PER_CHAPTER;
  const set = new Set<number>();

  if (durationSeconds > 0) {
    for (let t = 0; t < durationSeconds; t += intervalSeconds) {
      set.add(Math.min(t, durationSeconds - 0.1));
    }
  } else {
    set.add(0);
  }

  if (options.chapters?.length) {
    for (const ch of options.chapters) {
      const start = Math.max(0, ch.start);
      const end = Math.max(start, ch.end);
      const dur = end - start;
      if (dur <= 0) continue;
      if (framesPerChapter >= 2) {
        set.add(start + dur * 0.25);
        set.add(start + dur * 0.75);
      } else {
        set.add(start + dur * 0.5);
      }
    }
  }

  const times = Array.from(set).sort((a, b) => a - b);
  return times;
}

/**
 * Dedupe times that are within threshold seconds of each other (keep first).
 */
function dedupeTimes(times: number[], thresholdSeconds: number): number[] {
  if (times.length <= 1) return times;
  const out: number[] = [times[0]!];
  for (let i = 1; i < times.length; i++) {
    const t = times[i]!;
    if (t - out[out.length - 1]! >= thresholdSeconds) out.push(t);
  }
  return out;
}

/**
 * Extract candidate frames from the video: time-based, chapter-based, and optionally scene-based.
 * Returns list of { timeSeconds, path } for each frame. Caller must delete the files when done.
 */
export async function extractCandidateFrames(
  sourcePath: string,
  durationSeconds: number,
  options: ExtractCandidateFramesOptions
): Promise<CandidateFrame[]> {
  const { outputDir, useSceneDetection, maxWidth } = options;

  let times = collectSampleTimes(durationSeconds, options);

  if (useSceneDetection && durationSeconds > 0) {
    try {
      const sceneTimes = await getSceneChangeTimes(sourcePath);
      for (const t of sceneTimes) {
        times.push(t);
      }
      times.sort((a, b) => a - b);
    } catch {
      // ignore scene detection failure
    }
  }

  times = dedupeTimes(times, 0.5);

  const results: CandidateFrame[] = [];
  for (let i = 0; i < times.length; i++) {
    const timeSeconds = times[i]!;
    const outPath = path.join(outputDir, `frame_${i.toString().padStart(4, "0")}.png`);
    await extractFrame({ sourcePath, timeSeconds, outputPath: outPath, maxWidth });
    results.push({ timeSeconds, path: outPath });
  }

  return results;
}

const FINGERPRINT_SIZE = 16;

/**
 * Compute a simple RGB fingerprint for an image file (for diversity comparison).
 * Resize to 16x16, flatten to 768-dim vector.
 */
async function imageFingerprint(imagePath: string): Promise<number[]> {
  const buf = await sharp(imagePath)
    .resize(FINGERPRINT_SIZE, FINGERPRINT_SIZE, { fit: "fill" })
    .flatten() // ensure RGB only (3 channels) for consistent fingerprint length
    .raw()
    .toBuffer({ resolveWithObject: true });
  const arr = new Array(buf.data.length);
  for (let i = 0; i < buf.data.length; i++) {
    arr[i] = buf.data[i]!;
  }
  return arr;
}

/**
 * Squared L2 distance between two fingerprint vectors.
 */
function fingerprintDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) return 1e9;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return sum;
}

export interface SelectDiverseFramesOptions {
  /** Minimum distance (squared) to consider two frames different (default 0). */
  minDistanceSq?: number;
}

/**
 * From a list of candidate frames, select up to maxCount that are maximally diverse
 * using farthest-point sampling on image fingerprints (16x16 RGB).
 */
export async function selectDiverseFrames(
  candidates: CandidateFrame[],
  maxCount: number,
  _options?: SelectDiverseFramesOptions
): Promise<CandidateFrame[]> {
  if (candidates.length <= maxCount) return [...candidates];

  const fingerprints = await Promise.all(
    candidates.map((c) => imageFingerprint(c.path).catch(() => null))
  );

  const valid: { idx: number; fp: number[] }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const fp = fingerprints[i];
    if (fp) valid.push({ idx: i, fp });
  }

  if (valid.length <= maxCount) {
    return valid.map((v) => candidates[v.idx]!);
  }

  const selected: typeof valid = [];
  selected.push(valid[0]!);

  while (selected.length < maxCount) {
    let bestIdx = -1;
    let bestMinDist = -1;

    for (let i = 0; i < valid.length; i++) {
      const v = valid[i]!;
      if (selected.some((s) => s.idx === v.idx)) continue;
      let minDist = Infinity;
      for (const s of selected) {
        const d = fingerprintDistance(v.fp, s.fp);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) break;
    selected.push(valid[bestIdx]!);
  }

  return selected.map((s) => candidates[s.idx]!);
}
