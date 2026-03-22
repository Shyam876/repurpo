import sharp from "sharp";

export async function assessMaskQuality(
  mask: Buffer,
  width: number,
  height: number
): Promise<{ areaRatio: number; holeScore: number }> {
  const { data } = await sharp(mask, { raw: { width, height, channels: 1 } })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const arr = new Uint8Array(data);
  let on = 0;
  for (let i = 0; i < arr.length; i++) {
    if ((arr[i] ?? 0) > 128) on++;
  }
  const areaRatio = on / Math.max(1, arr.length);

  // Cheap hole heuristic: count transitions along scanlines
  let transitions = 0;
  for (let y = 0; y < height; y++) {
    let prev = (arr[y * width] ?? 0) > 128 ? 1 : 0;
    for (let x = 1; x < width; x++) {
      const cur = (arr[y * width + x] ?? 0) > 128 ? 1 : 0;
      if (cur !== prev) transitions++;
      prev = cur;
    }
  }
  const holeScore = transitions / Math.max(1, width * height);

  return { areaRatio, holeScore };
}

/**
 * Local alpha heuristic (Sharp luminance vs image mean — not the Python `rembg` package).
 * Used when SAM2 is unavailable or fails.
 */
export async function segmentWithLocalAlphaFallback(
  imageBuffer: Buffer
): Promise<{ maskedPng: Buffer; maskPng: Buffer }> {
  const base = sharp(imageBuffer).ensureAlpha();
  const meta = await base.metadata();
  const w = meta.width ?? 640;
  const h = meta.height ?? 360;

  const { data } = await sharp(imageBuffer).resize(w, h).grayscale().raw().toBuffer({ resolveWithObject: true });
  const grey = new Uint8Array(data);
  let sum = 0;
  for (let i = 0; i < grey.length; i++) sum += grey[i] ?? 0;
  const mean = sum / Math.max(1, grey.length);

  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < grey.length; i++) {
    const g = grey[i] ?? 0;
    const dist = Math.abs(g - mean);
    // Binary 0/255 only: validateSegmentationMaskedPng treats "transparent" as alpha < 10.
    // The old tri-state used alpha=128 for 10 < dist <= 18; those pixels were neither
    // transparent nor opaque in the validator, often causing spurious mask_too_small.
    // Use the same dist cutoff as the old "full" subject (dist > 18), mapping everything else to 0.
    alpha[i] = dist > 18 ? 255 : 0;
  }

  const maskBuf = await sharp(Buffer.from(alpha), { raw: { width: w, height: h, channels: 1 } })
    .png()
    .toBuffer();

  const rgba = await sharp(imageBuffer).resize(w, h).ensureAlpha().raw().toBuffer();
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i] ?? 0;
    out[i * 4] = rgba[i * 4] ?? 0;
    out[i * 4 + 1] = rgba[i * 4 + 1] ?? 0;
    out[i * 4 + 2] = rgba[i * 4 + 2] ?? 0;
    out[i * 4 + 3] = a;
  }

  const maskedPng = await sharp(Buffer.from(out), { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();

  return { maskedPng, maskPng: maskBuf };
}

/** @deprecated Use `segmentWithLocalAlphaFallback` — kept for older imports. */
export const segmentWithRembg = segmentWithLocalAlphaFallback;
