import sharp from "sharp";

/** Build RGBA cutout: source RGB × mask luminance as alpha (fal sam2/auto-segment combined_mask). */
export async function applyMaskAsAlpha(source: Buffer, mask: Buffer): Promise<Buffer> {
  const srcMeta = await sharp(source).metadata();
  const w = srcMeta.width ?? 1;
  const h = srcMeta.height ?? 1;
  const rgb = await sharp(source).resize(w, h).ensureAlpha().raw().toBuffer();
  const maskBuf = await sharp(mask).resize(w, h).grayscale().raw().toBuffer();
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = (maskBuf[i] ?? 0) / 255;
    out[i * 4] = rgb[i * 4] ?? 0;
    out[i * 4 + 1] = rgb[i * 4 + 1] ?? 0;
    out[i * 4 + 2] = rgb[i * 4 + 2] ?? 0;
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}
