import sharp from "sharp";

import type { Rect } from "../../contracts/ThumbnailBriefHybrid";

/**
 * Face regions from alpha silhouette — top portion of non-transparent bbox (blueprint MVP).
 */
export async function detectFacesInMaskedPng(maskedPngBuffer: Buffer): Promise<Rect[]> {
  const { data, info } = await sharp(maskedPngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const ch = info.channels;
  if (ch !== 4) return [];

  let minX = w,
    minY = h,
    maxX = 0,
    maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3] ?? 0;
      if (a > 32) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return [];

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const faceH = Math.max(24, Math.floor(bh * 0.42));
  const faceY = minY;
  return [
    {
      x: minX,
      y: faceY,
      width: bw,
      height: faceH,
    },
  ];
}
