import sharp from "sharp";

import type { SubjectZone } from "../../contracts/ThumbnailBriefHybrid";

/** Black rectangles over subject zones for coherence img2img (blueprint §15.2). */
export async function buildMaskedCompositeForCoherence(
  compositePreBuffer: Buffer,
  subjectZones: SubjectZone[]
): Promise<Buffer> {
  let img = sharp(compositePreBuffer).ensureAlpha();
  const overlays: sharp.OverlayOptions[] = [];
  for (const z of subjectZones) {
    const black = await sharp({
      create: {
        width: Math.max(1, Math.round(z.width)),
        height: Math.max(1, Math.round(z.height)),
        channels: 3,
        background: "#000000",
      },
    })
      .png()
      .toBuffer();
    overlays.push({ input: black, left: Math.round(z.x), top: Math.round(z.y), blend: "over" });
  }
  return img.composite(overlays).jpeg({ quality: 95 }).toBuffer();
}
