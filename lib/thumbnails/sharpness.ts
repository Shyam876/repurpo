/**
 * Sharpness (blur) detection for candidate frames.
 * Uses Laplacian variance: higher score = sharper image.
 */
import sharp from "sharp";

const SAMPLE_SIZE = 64;

/**
 * Compute a sharpness score for an image (Laplacian variance on grayscale).
 * Higher = sharper. Blurry images have low variance.
 * Returns 0 on error.
 */
export async function getSharpnessScore(imagePath: string): Promise<number> {
  try {
    const { data, info } = await sharp(imagePath)
      .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    if (w < 3 || h < 3) return 0;

    const lap: number[] = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const c = data[i] ?? 0;
        const l = data[i - 1] ?? 0;
        const r = data[i + 1] ?? 0;
        const u = data[i - w] ?? 0;
        const d = data[i + w] ?? 0;
        lap.push(4 * c - l - r - u - d);
      }
    }

    if (lap.length === 0) return 0;
    const mean = lap.reduce((a, b) => a + b, 0) / lap.length;
    const variance = lap.reduce((a, b) => a + (b - mean) ** 2, 0) / lap.length;
    return Math.max(0, variance);
  } catch {
    return 0;
  }
}

/**
 * Same as getSharpnessScore but from a buffer (e.g. in-memory PNG).
 */
export async function getSharpnessScoreFromBuffer(buffer: Buffer): Promise<number> {
  try {
    const { data, info } = await sharp(buffer)
      .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    if (w < 3 || h < 3) return 0;

    const lap: number[] = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const c = data[i] ?? 0;
        const l = data[i - 1] ?? 0;
        const r = data[i + 1] ?? 0;
        const u = data[i - w] ?? 0;
        const d = data[i + w] ?? 0;
        lap.push(4 * c - l - r - u - d);
      }
    }

    if (lap.length === 0) return 0;
    const mean = lap.reduce((a, b) => a + b, 0) / lap.length;
    const variance = lap.reduce((a, b) => a + (b - mean) ** 2, 0) / lap.length;
    return Math.max(0, variance);
  } catch {
    return 0;
  }
}

export interface CandidateFrameWithScore {
  timeSeconds: number;
  path: string;
  sharpnessScore: number;
}

/**
 * Score candidates by sharpness, then return top maxCount (sorted by score descending).
 */
export async function selectSharpFrames(
  candidates: Array<{ timeSeconds: number; path: string }>,
  maxCount: number
): Promise<CandidateFrameWithScore[]> {
  const scored = await Promise.all(
    candidates.map(async (c) => ({
      ...c,
      sharpnessScore: await getSharpnessScore(c.path),
    }))
  );
  scored.sort((a, b) => b.sharpnessScore - a.sharpnessScore);
  return scored.slice(0, maxCount);
}
