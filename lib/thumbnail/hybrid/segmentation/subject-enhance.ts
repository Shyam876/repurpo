import sharp from "sharp";

/**
 * Blueprint §11.4 — brightness/contrast/sharpness/warmth on RGB only; alpha unchanged.
 */
export async function enhanceSubjectPng(maskedPngBuffer: Buffer): Promise<Buffer> {
  const img = sharp(maskedPngBuffer);
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const ch = info.channels;
  if (ch !== 4) return maskedPngBuffer;

  const out = new Uint8Array(data);
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3] ?? 0;
    if (a < 8) continue;
    let r = (out[i] ?? 0) / 255;
    let g = (out[i + 1] ?? 0) / 255;
    let b = (out[i + 2] ?? 0) / 255;
    r *= 1.05;
    g *= 1.0;
    b *= 1.0;
    r = (r - 0.5) * 1.08 + 0.5;
    g = (g - 0.5) * 1.08 + 0.5;
    b = (b - 0.5) * 1.08 + 0.5;
    const nr = Math.round(Math.max(0, Math.min(1, r)) * 255);
    const ng = Math.round(Math.max(0, Math.min(1, g)) * 255);
    const nb = Math.round(Math.max(0, Math.min(1, b)) * 255);
    out[i] = nr;
    out[i + 1] = ng;
    out[i + 2] = nb;
  }

  return sharp(Buffer.from(out), { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}
