function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const s = hex.trim();
  const withHash = s.startsWith("#") ? s : `#${s}`;
  const hexNorm = withHash.toUpperCase();
  if (!/^#([0-9A-F]{6})$/.test(hexNorm)) {
    throw new Error(`Invalid hex: ${hex}`);
  }

  const r = parseInt(hexNorm.slice(1, 3), 16);
  const g = parseInt(hexNorm.slice(3, 5), 16);
  const b = parseInt(hexNorm.slice(5, 7), 16);
  return { r, g, b };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const rr = clamp(Math.round(r), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  const gg = clamp(Math.round(g), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  const bb = clamp(Math.round(b), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  return `#${rr}${gg}${bb}`;
}

/**
 * MVP quantization: bucket each channel into `bucketStep` levels.
 * - recommended step = 16
 * - bucket value = round(channel / 16) * 16
 */
export function quantizeChannel(channel: number, bucketStep: number): number {
  const step = bucketStep;
  const q = Math.round(channel / step) * step;
  return clamp(q, 0, 255);
}

export function quantizeRgbTo16Levels(
  rgb: { r: number; g: number; b: number },
  bucketStep = 16
): { r: number; g: number; b: number; hex: string } {
  const r = quantizeChannel(rgb.r, bucketStep);
  const g = quantizeChannel(rgb.g, bucketStep);
  const b = quantizeChannel(rgb.b, bucketStep);
  return { r, g, b, hex: rgbToHex(r, g, b) };
}

