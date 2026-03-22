import sharp from "sharp";

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * Appendix E: display composite score for sorting (non-UI frames).
 * sharpness * 0.30 + face_score * 0.40 + lighting * 0.30
 */
export async function scoreFrameForDisplay(options: {
  imageBuffer: Buffer;
  faceCount: number;
}): Promise<{ sharpness: number; faceScore: number; lighting: number; compositeScore: number }> {
  const { data, info } = await sharp(options.imageBuffer)
    .resize(256, 256, { fit: "cover" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const lap: number[] = [];
  const hist = new Array<number>(256).fill(0);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const c = data[i] ?? 0;
      const l = data[i - 1] ?? 0;
      const r = data[i + 1] ?? 0;
      const u = data[i - w] ?? 0;
      const d = data[i + w] ?? 0;
      hist[c] = (hist[c] ?? 0) + 1;
      const lapVal = 4 * c - l - r - u - d;
      lap.push(lapVal);
    }
  }

  const meanLap = lap.reduce((a, b) => a + b, 0) / Math.max(1, lap.length);
  const varianceLap = lap.reduce((a, b) => a + (b - meanLap) ** 2, 0) / Math.max(1, lap.length);
  const sharpness = clamp01(varianceLap / 500);

  const fc = Math.max(0, options.faceCount);
  const faceScore = clamp01(Math.min(fc * 0.4, 0.8));

  const lowClip = (hist.slice(0, 13).reduce((a, b) => a + b, 0) || 0) / Math.max(1, w * h);
  const highClip = (hist.slice(243).reduce((a, b) => a + b, 0) || 0) / Math.max(1, w * h);
  const lighting = clamp01(1 - lowClip * 2 - highClip * 1.5);

  const compositeScore = sharpness * 0.3 + faceScore * 0.4 + lighting * 0.3;

  return { sharpness, faceScore, lighting, compositeScore };
}
