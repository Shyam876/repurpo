import sharp from "sharp";

/** Appendix E defaults */
export const UI_FRAME_THRESHOLD = 0.65;
export const TOP_STRIP_HEIGHT_RATIO = 0.1;
const CANNY_LOW = 50;
const CANNY_HIGH = 150;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function edgeDensityFromGrey(data: Uint8Array, w: number, h: number, rect: { x0: number; y0: number; x1: number; y1: number }): number {
  let sum = 0;
  let count = 0;
  const x0 = Math.max(1, rect.x0);
  const y0 = Math.max(1, rect.y0);
  const x1 = Math.min(w - 2, rect.x1);
  const y1 = Math.min(h - 2, rect.y1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      const c = data[i] ?? 0;
      const gx = (data[i + 1] ?? 0) - (data[i - 1] ?? 0);
      const gy = (data[i + w] ?? 0) - (data[i - w] ?? 0);
      const mag = Math.sqrt(gx * gx + gy * gy);
      const strong = mag >= CANNY_LOW && mag <= CANNY_HIGH ? 1 : mag > CANNY_HIGH ? 1 : 0;
      sum += strong;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function horizontalLineDensity(data: Uint8Array, w: number, h: number): number {
  let sum = 0;
  const kernelW = Math.min(40, Math.floor(w / 8));
  for (let y = 1; y < h - 1; y++) {
    let row = 0;
    for (let x = 1; x < w - 1; x++) {
      const gx = (data[y * w + x + 1] ?? 0) - (data[y * w + x - 1] ?? 0);
      if (Math.abs(gx) < 8) row += 1;
    }
    sum += row / Math.max(1, w - 2);
  }
  return sum / Math.max(1, h - 2);
}

function colourStd(data: Uint8Array, w: number, h: number): number {
  let m = 0;
  const n = data.length;
  for (let i = 0; i < n; i++) m += data[i] ?? 0;
  m /= Math.max(1, n);
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = (data[i] ?? 0) - m;
    v += d * d;
  }
  return Math.sqrt(v / Math.max(1, n)) / 64;
}

export interface UiFrameMetrics {
  topEdgeDensity: number;
  fullEdgeDensity: number;
  hLineDensity: number;
  colourStdNorm: number;
  uiScore: number;
  isUiFrame: boolean;
}

/**
 * Heuristic UI/screencast detector (blueprint Appendix E). Uses Sharp greyscale + gradient edges.
 */
export async function classifyUiFrame(imageBuffer: Buffer): Promise<UiFrameMetrics> {
  const { data, info } = await sharp(imageBuffer)
    .resize(320, 180, { fit: "inside" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const arr = new Uint8Array(data);
  const stripH = Math.max(2, Math.floor(h * TOP_STRIP_HEIGHT_RATIO));
  const topEdge = edgeDensityFromGrey(arr, w, h, { x0: 1, y0: 1, x1: w - 2, y1: stripH });
  const fullEdge = edgeDensityFromGrey(arr, w, h, { x0: 1, y0: 1, x1: w - 2, y1: h - 2 });
  const hLine = horizontalLineDensity(arr, w, h);
  const cstd = colourStd(arr, w, h);
  const colourStdNorm = clamp01(cstd);

  const score =
    topEdge * 0.35 + fullEdge * 0.3 + Math.min(1, hLine / 3) * 0.3 + colourStdNorm * 0.05;
  const uiScore = clamp01(score);

  return {
    topEdgeDensity: topEdge,
    fullEdgeDensity: fullEdge,
    hLineDensity: hLine,
    colourStdNorm,
    uiScore,
    isUiFrame: uiScore >= UI_FRAME_THRESHOLD,
  };
}
