import sharp from "sharp";

import type { Rect } from "../../contracts/ThumbnailBriefHybrid";
import { enhanceSubjectPng } from "./subject-enhance";
import { detectBestPersonBox } from "./person-detect-fal";
import { validateSubjectCropPng } from "./validate-subject-crop";

function padFraction(): number {
  const v = process.env.THUMBNAIL_PERSON_PAD_FRAC?.trim();
  const n = v ? Number(v) : 0.12;
  return Number.isFinite(n) && n >= 0 && n <= 0.45 ? n : 0.12;
}

function centerCoverRatio(): number {
  const v = process.env.THUMBNAIL_PERSON_CENTER_COVER?.trim();
  const n = v ? Number(v) : 0.82;
  return Number.isFinite(n) && n > 0.3 && n <= 1 ? n : 0.82;
}

export function centerCropRect(imageWidth: number, imageHeight: number, cover = centerCoverRatio()): Rect {
  const cw = Math.max(32, Math.floor(imageWidth * cover));
  const ch = Math.max(32, Math.floor(imageHeight * cover));
  const x = Math.max(0, Math.floor((imageWidth - cw) / 2));
  const y = Math.max(0, Math.floor((imageHeight - ch) / 2));
  return {
    x,
    y,
    width: Math.min(cw, imageWidth - x),
    height: Math.min(ch, imageHeight - y),
  };
}

export function clampRectToImage(r: Rect, iw: number, ih: number): Rect {
  let x = Math.max(0, Math.floor(r.x));
  let y = Math.max(0, Math.floor(r.y));
  let w = Math.floor(r.width);
  let h = Math.floor(r.height);
  if (x >= iw || y >= ih) return { x: 0, y: 0, width: Math.min(iw, 32), height: Math.min(ih, 32) };
  w = Math.min(w, iw - x);
  h = Math.min(h, ih - y);
  w = Math.max(32, w);
  h = Math.max(32, h);
  w = Math.min(w, iw - x);
  h = Math.min(h, ih - y);
  return { x, y, width: w, height: h };
}

export function padRect(r: Rect, iw: number, ih: number, padFrac = padFraction()): Rect {
  const m = Math.max(r.width, r.height);
  const p = Math.floor(m * padFrac);
  return clampRectToImage(
    {
      x: r.x - p,
      y: r.y - p,
      width: r.width + 2 * p,
      height: r.height + 2 * p,
    },
    iw,
    ih
  );
}

function faceHeuristicInCrop(cropW: number, cropH: number): Rect {
  const fh = Math.max(24, Math.floor(cropH * 0.42));
  return { x: 0, y: 0, width: cropW, height: fh };
}

export interface PersonCropArtifacts {
  maskedPng: Buffer;
  maskPng: Buffer;
  faceBoxes: Rect[];
  subjectBbox: Rect;
  provider: string;
  validationCode: string;
  degraded: boolean;
  cropRectSource: Rect;
  detectorConfidence: number | null;
}

/**
 * Builds opaque subject PNG + placeholder mask from stripped frame/photo buffer using person detection + crop.
 */
export async function buildPersonCropArtifacts(options: {
  workBuffer: Buffer;
  imageUrl: string;
  onFallback: (code: string) => void;
}): Promise<PersonCropArtifacts> {
  const meta = await sharp(options.workBuffer).metadata();
  const iw = meta.width ?? 0;
  const ih = meta.height ?? 0;
  if (iw < 8 || ih < 8) {
    throw new Error("Person crop: input dimensions too small");
  }

  let cropRect: Rect;
  let provider = "center_crop";
  let detectorConfidence: number | null = null;
  let degraded = false;

  const det = await detectBestPersonBox({
    imageUrl: options.imageUrl,
    onFallback: options.onFallback,
  });

  if (det) {
    cropRect = padRect(det.rect, iw, ih);
    detectorConfidence = det.confidence;
    provider = "detector_fal";
    if (det.confidence < 0.25) {
      degraded = true;
      options.onFallback("person_detect_low_confidence");
    }
  } else {
    options.onFallback("person_crop_center_fallback");
    cropRect = centerCropRect(iw, ih);
    degraded = true;
  }

  const extracted = await sharp(options.workBuffer)
    .extract({
      left: cropRect.x,
      top: cropRect.y,
      width: cropRect.width,
      height: cropRect.height,
    })
    .ensureAlpha()
    .png()
    .toBuffer();

  let maskedPng = await enhanceSubjectPng(extracted);

  const v = await validateSubjectCropPng(maskedPng);
  if (!v.ok) {
    options.onFallback(`person_crop_validate_${v.code}`);
    const fb = centerCropRect(iw, ih);
    maskedPng = await enhanceSubjectPng(
      await sharp(options.workBuffer)
        .extract({ left: fb.x, top: fb.y, width: fb.width, height: fb.height })
        .ensureAlpha()
        .png()
        .toBuffer()
    );
    cropRect = fb;
    degraded = true;
    provider = "center_crop";
    detectorConfidence = null;
    const v2 = await validateSubjectCropPng(maskedPng);
    if (!v2.ok) {
      throw new Error(`Person crop: fallback center crop still invalid (${v2.code})`);
    }
  }

  const vm = await sharp(maskedPng).metadata();
  const cw = vm.width ?? cropRect.width;
  const ch = vm.height ?? cropRect.height;

  const maskPng = await sharp({
    create: {
      width: Math.max(1, cw),
      height: Math.max(1, ch),
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .png()
    .toBuffer();

  const faceBoxes = [faceHeuristicInCrop(cw, ch)];
  const subjectBbox: Rect = { x: 0, y: 0, width: cw, height: ch };

  return {
    maskedPng,
    maskPng,
    faceBoxes,
    subjectBbox,
    provider,
    validationCode: degraded ? "crop_ok_degraded" : "crop_ok",
    degraded,
    cropRectSource: cropRect,
    detectorConfidence,
  };
}
