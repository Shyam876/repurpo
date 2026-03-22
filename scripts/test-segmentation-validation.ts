/**
 * Quick sanity checks for segmentation validation + letterbox strip (no network).
 * Run: npm run test:segmentation
 */
import assert from "assert";
import sharp from "sharp";

import { validateSegmentationMaskedPng } from "../lib/thumbnail/hybrid/segmentation/validate-mask-alpha";
import { validateSubjectCropPng } from "../lib/thumbnail/hybrid/segmentation/validate-subject-crop";
import { stripLetterboxPng } from "../lib/thumbnail/hybrid/segmentation/strip-letterbox";

async function main() {
  const w = 160;
  const h = 90;
  const opaque = await sharp({
    create: { width: w, height: h, channels: 4, background: { r: 100, g: 100, b: 100, alpha: 1 } },
  })
    .png()
    .toBuffer();
  const r1 = await validateSegmentationMaskedPng(opaque);
  assert.strictEqual(r1.ok, false, "fully opaque should fail");
  assert.strictEqual(r1.code, "mask_too_small");

  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 200;
    rgba[i * 4 + 1] = 50;
    rgba[i * 4 + 2] = 50;
    rgba[i * 4 + 3] = i < w * h * 0.2 ? 0 : 255;
  }
  const cutout = await sharp(Buffer.from(rgba), { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
  const r2 = await validateSegmentationMaskedPng(cutout);
  assert.strictEqual(r2.ok, true, "20% transparent should pass");

  const barH = Math.floor(h * 0.1);
  const letterboxed = await sharp({
    create: { width: w, height: h + 2 * barH, channels: 3, background: { r: 0, g: 0, b: 0 } },
  })
    .composite([
      {
        input: await sharp({
          create: { width: w, height: h, channels: 3, background: { r: 200, g: 200, b: 200 } },
        })
          .png()
          .toBuffer(),
        top: barH,
        left: 0,
      },
    ])
    .png()
    .toBuffer();

  const stripped = await stripLetterboxPng(letterboxed);
  assert.strictEqual(stripped.cropped, true);
  const sm = await sharp(stripped.buffer).metadata();
  assert.strictEqual(sm.height, h);

  const barW = Math.floor(w * 0.08);
  const pillarboxed = await sharp({
    create: { width: w + 2 * barW, height: h, channels: 3, background: { r: 0, g: 0, b: 0 } },
  })
    .composite([
      {
        input: await sharp({
          create: { width: w, height: h, channels: 3, background: { r: 180, g: 40, b: 40 } },
        })
          .png()
          .toBuffer(),
        top: 0,
        left: barW,
      },
    ])
    .png()
    .toBuffer();

  const strippedP = await stripLetterboxPng(pillarboxed);
  assert.strictEqual(strippedP.cropped, true);
  const pm = await sharp(strippedP.buffer).metadata();
  assert.strictEqual(pm.width, w);

  const opaqueCrop = await sharp({
    create: { width: 200, height: 200, channels: 4, background: { r: 50, g: 100, b: 200, alpha: 1 } },
  })
    .png()
    .toBuffer();
  const cr = await validateSubjectCropPng(opaqueCrop);
  assert.strictEqual(cr.ok, true, "opaque crop should pass subject-crop validation");

  console.log("test-segmentation-validation: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
