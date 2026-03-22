import sharp from "sharp";

import type { SubjectZone } from "../../contracts/ThumbnailBriefHybrid";

/**
 * Restores subject pixels from the original pre-coherence composite over coherence output (Appendix F).
 */
export async function blendCoherenceWithOriginalSubjects(options: {
  coherenceBuffer: Buffer;
  originalPreBuffer: Buffer;
  subjectZones: SubjectZone[];
}): Promise<Buffer> {
  const { coherenceBuffer, originalPreBuffer, subjectZones } = options;
  let coherence = await sharp(coherenceBuffer).resize(1280, 720, { fit: "fill" }).ensureAlpha().png().toBuffer();
  const original = await sharp(originalPreBuffer).resize(1280, 720, { fit: "fill" }).ensureAlpha().png().toBuffer();

  const overlays: sharp.OverlayOptions[] = [];
  for (const z of subjectZones) {
    const w = Math.max(1, Math.round(z.width));
    const h = Math.max(1, Math.round(z.height));
    const x = Math.round(z.x);
    const y = Math.round(z.y);
    const crop = await sharp(originalPreBuffer)
      .resize(1280, 720, { fit: "fill" })
      .extract({ left: x, top: y, width: w, height: h })
      .png()
      .toBuffer();
    overlays.push({ input: crop, left: x, top: y, blend: "over" });
  }

  if (overlays.length === 0) return coherenceBuffer;
  return sharp(coherence).composite(overlays).png().toBuffer();
}
