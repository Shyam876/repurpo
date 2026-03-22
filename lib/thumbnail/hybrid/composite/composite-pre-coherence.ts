import sharp from "sharp";

import type { EnhancementTemplate, SubjectZone } from "../../contracts/ThumbnailBriefHybrid";
import { splitEnhancementOrder, mulberry32 } from "./enhancement-templates";
import { applyCinematicGrade, applyVignette } from "./lut-and-vignette";

export interface CompositeInput {
  backgroundBuffer: Buffer;
  subjects: Array<{ maskedPngBuffer: Buffer; zone: SubjectZone }>;
  enhancement_templates: EnhancementTemplate[];
  fluxSeed: number;
}

export async function compositePreCoherence(input: CompositeInput): Promise<Buffer> {
  let base = await sharp(input.backgroundBuffer).resize(1280, 720, { fit: "cover" }).ensureAlpha().png().toBuffer();

  const { pre, post } = splitEnhancementOrder(input.enhancement_templates);
  const rng = mulberry32(input.fluxSeed);

  for (const t of pre) {
    if (t === "colour_glow") {
      const glow = await sharp(base).blur(22).modulate({ brightness: 1.15 }).toBuffer();
      base = await sharp(base).composite([{ input: glow, blend: "screen" }]).png().toBuffer();
    }
    if (t === "speed_lines") {
      const n = 8 + Math.floor(rng() * 6);
      const lines: sharp.OverlayOptions[] = [];
      for (let i = 0; i < n; i++) {
        const x = Math.floor(rng() * 1280);
        const h = 40 + Math.floor(rng() * 200);
        const strip = await sharp({
          create: { width: 3, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.12 } },
        })
          .png()
          .toBuffer();
        lines.push({ input: strip, left: x, top: Math.floor(rng() * (720 - h)), blend: "screen" });
      }
      if (lines.length) base = await sharp(base).composite(lines).png().toBuffer();
    }
    if (t === "particle_burst") {
      const dots: sharp.OverlayOptions[] = [];
      for (let i = 0; i < 24; i++) {
        const sz = 2 + Math.floor(rng() * 4);
        const dot = await sharp({
          create: {
            width: sz,
            height: sz,
            channels: 4,
            background: { r: 255, g: 255, b: 255, alpha: 0.35 },
          },
        })
          .png()
          .toBuffer();
        dots.push({ input: dot, left: Math.floor(rng() * 1280), top: Math.floor(rng() * 720) });
      }
      base = await sharp(base).composite(dots).png().toBuffer();
    }
    if (t === "halftone_bg") {
      base = await sharp(base).blur(0.5).modulate({ saturation: 0.85 }).png().toBuffer();
    }
  }

  for (const sub of input.subjects) {
    const resized = await sharp(sub.maskedPngBuffer)
      .resize(Math.max(32, sub.zone.width), Math.max(32, sub.zone.height), { fit: "contain" })
      .png()
      .toBuffer();
    base = await sharp(base)
      .composite([{ input: resized, left: sub.zone.x, top: sub.zone.y, blend: "over" }])
      .png()
      .toBuffer();
  }

  for (const t of post) {
    if (t === "hard_white_outline") {
      const edge = await sharp(base).greyscale().threshold(12).blur(1).toBuffer();
      base = await sharp(base).composite([{ input: edge, blend: "over" }]).png().toBuffer();
    }
    if (t === "drop_shadow") {
      const shadow = await sharp(base).blur(10).modulate({ brightness: 0.45 }).toBuffer();
      base = await sharp(base).composite([{ input: shadow, top: 5, left: 5, blend: "over" }]).png().toBuffer();
    }
    if (t === "rim_light") {
      base = await sharp(base).modulate({ brightness: 1.04, saturation: 1.05 }).png().toBuffer();
    }
    if (t === "neon_outline") {
      base = await sharp(base).modulate({ saturation: 1.2 }).png().toBuffer();
    }
    if (t === "vignette_clean") {
      base = await applyVignette(base, 0.85);
    }
    if (t === "cinematic_grade") {
      base = await applyCinematicGrade(base);
    }
  }

  return base;
}
