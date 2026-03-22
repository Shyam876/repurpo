import sharp from "sharp";

function relativeLuminance(r: number, g: number, b: number): number {
  const rs = r / 255;
  const gs = g / 255;
  const bs = b / 255;
  const R = rs <= 0.03928 ? rs / 12.92 : Math.pow((rs + 0.055) / 1.055, 2.4);
  const G = gs <= 0.03928 ? gs / 12.92 : Math.pow((gs + 0.055) / 1.055, 2.4);
  const B = bs <= 0.03928 ? bs / 12.92 : Math.pow((bs + 0.055) / 1.055, 2.4);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function parseHex(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace(/^#/, "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** WCAG 2.1 contrast ratio vs RGB backdrop (blueprint §16.6). */
export function contrastRatioRgb(hex: string, rgb: { r: number; g: number; b: number }): number {
  const fg = parseHex(hex);
  const L1 = relativeLuminance(fg.r, fg.g, fg.b);
  const L2 = relativeLuminance(rgb.r, rgb.g, rgb.b);
  const lighter = Math.max(L1, L2);
  const darker = Math.min(L1, L2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface TextColours {
  primary: string;
  secondary: string;
  backing: string;
}

export async function selectTextColours(options: {
  compositeBuffer: Buffer;
  textZone: { x: number; y: number; width: number; height: number };
  candidates: string[];
}): Promise<TextColours> {
  const { data, info } = await sharp(options.compositeBuffer)
    .extract({
      left: Math.max(0, Math.round(options.textZone.x)),
      top: Math.max(0, Math.round(options.textZone.y)),
      width: Math.max(1, Math.round(options.textZone.width)),
      height: Math.max(1, Math.round(options.textZone.height)),
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let i = 0; i < data.length; i += ch) {
    r += data[i] ?? 0;
    g += data[i + 1] ?? 0;
    b += data[i + 2] ?? 0;
    n++;
  }
  if (n === 0) n = 1;
  const backdrop = { r: r / n, g: g / n, b: b / n };

  let best = options.candidates[0] ?? "#ffffff";
  let bestRatio = 0;
  for (const c of options.candidates) {
    const ratio = contrastRatioRgb(c, backdrop);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = c;
    }
  }

  const backing = bestRatio >= 4.5 ? "transparent" : "rgba(0,0,0,0.55)";
  return {
    primary: best,
    secondary: bestRatio >= 4.5 ? "#dddddd" : "#ffffff",
    backing,
  };
}
