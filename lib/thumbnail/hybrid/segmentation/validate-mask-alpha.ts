import sharp from "sharp";

/** Pixels with alpha below this count as "transparent" for ratio stats. */
const ALPHA_TRANSPARENT_MAX = 10;
/** Pixels with alpha above this count as opaque subject. */
const ALPHA_OPAQUE_MIN = 245;

export type SegmentationValidationCode =
  | "ok"
  | "mask_too_small"
  | "subject_too_small"
  | "subject_missing"
  | "invalid_file"
  | "not_rgba";

export interface SegmentationValidationResult {
  ok: boolean;
  code: SegmentationValidationCode;
  detail?: string;
  /** Fraction of pixels that are mostly transparent (alpha < ALPHA_TRANSPARENT_MAX). */
  transparentRatio: number;
  /** Fraction of pixels that are mostly opaque subject (alpha > ALPHA_OPAQUE_MIN). */
  opaqueRatio: number;
}

/**
 * Validates a masked subject PNG: must be RGBA with plausible alpha statistics.
 * Rejects near-full-opacity rectangles (no real cutout) and inverted / empty masks.
 */
export async function validateSegmentationMaskedPng(buffer: Buffer): Promise<SegmentationValidationResult> {
  try {
    const meta = await sharp(buffer).metadata();
    if (meta.width == null || meta.height == null) {
      return {
        ok: false,
        code: "invalid_file",
        detail: "missing dimensions",
        transparentRatio: 0,
        opaqueRatio: 0,
      };
    }

    const w = meta.width;
    const h = meta.height;
    const { data, info } = await sharp(buffer)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    if (info.channels !== 4) {
      return {
        ok: false,
        code: "not_rgba",
        detail: `channels=${info.channels}`,
        transparentRatio: 0,
        opaqueRatio: 0,
      };
    }

    const n = w * h;
    let transparent = 0;
    let opaque = 0;
    for (let i = 0; i < n; i++) {
      const a = data[i * 4 + 3] ?? 0;
      if (a < ALPHA_TRANSPARENT_MAX) transparent++;
      if (a > ALPHA_OPAQUE_MIN) opaque++;
    }

    const transparentRatio = transparent / n;
    const opaqueRatio = opaque / n;

    if (transparentRatio < 0.1) {
      return {
        ok: false,
        code: "mask_too_small",
        transparentRatio,
        opaqueRatio,
      };
    }
    if (opaqueRatio < 0.05) {
      return {
        ok: false,
        code: "subject_too_small",
        transparentRatio,
        opaqueRatio,
      };
    }
    if (transparentRatio > 0.97) {
      return {
        ok: false,
        code: "subject_missing",
        transparentRatio,
        opaqueRatio,
      };
    }

    return { ok: true, code: "ok", transparentRatio, opaqueRatio };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      code: "invalid_file",
      detail: msg,
      transparentRatio: 0,
      opaqueRatio: 0,
    };
  }
}
