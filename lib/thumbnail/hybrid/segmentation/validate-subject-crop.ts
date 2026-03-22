import sharp from "sharp";

import { validateSegmentationMaskedPng } from "./validate-mask-alpha";

export type SubjectCropValidationCode = "ok" | "invalid_file" | "crop_too_small" | "crop_too_large";

export interface SubjectCropValidationResult {
  ok: boolean;
  code: SubjectCropValidationCode;
  detail?: string;
}

const MIN_EDGE = 32;
const MAX_EDGE = 8192;

/**
 * Validates an opaque (or mostly opaque) subject crop PNG for compositing.
 * Unlike validateSegmentationMaskedPng, does not require transparent pixels.
 */
export async function validateSubjectCropPng(buffer: Buffer): Promise<SubjectCropValidationResult> {
  try {
    const meta = await sharp(buffer).metadata();
    if (meta.width == null || meta.height == null) {
      return { ok: false, code: "invalid_file", detail: "missing dimensions" };
    }
    const w = meta.width;
    const h = meta.height;
    if (w < MIN_EDGE || h < MIN_EDGE) {
      return { ok: false, code: "crop_too_small", detail: `${w}x${h}` };
    }
    if (w > MAX_EDGE || h > MAX_EDGE) {
      return { ok: false, code: "crop_too_large", detail: `${w}x${h}` };
    }
    await sharp(buffer).ensureAlpha().raw().toBuffer();
    return { ok: true, code: "ok" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, code: "invalid_file", detail: msg };
  }
}

export async function validateStoredSubjectLayer(
  buffer: Buffer,
  subjectPipeline: string | null | undefined
): Promise<{ ok: boolean; code: string; detail?: string }> {
  if (subjectPipeline === "person_crop") {
    const r = await validateSubjectCropPng(buffer);
    return { ok: r.ok, code: r.code, detail: r.detail };
  }
  const r = await validateSegmentationMaskedPng(buffer);
  return { ok: r.ok, code: r.code, detail: r.detail };
}
