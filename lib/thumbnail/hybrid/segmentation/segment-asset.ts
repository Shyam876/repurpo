import sharp from "sharp";

import { prisma } from "../../../db";
import { getDownloadUrl, getObjectBuffer, uploadBuffer } from "../../../storage";
import type { Rect } from "../../contracts/ThumbnailBriefHybrid";
import { assessMaskQuality, segmentWithLocalAlphaFallback } from "./rembg-fallback";
import { segmentWithSam2, sam2WithPointPrompt } from "./sam2-client";
import { detectFacesInMaskedPng } from "./face-boxes";
import { enhanceSubjectPng } from "./subject-enhance";
import { segmentationMaskedPngKey, segmentationMaskKey } from "../paths";
import { hasFalKey } from "../fal-config";
import { applyMaskAsAlpha } from "./apply-mask-alpha";
import { stripLetterboxPng } from "./strip-letterbox";
import { validateSegmentationMaskedPng } from "./validate-mask-alpha";
import { SegmentationError } from "./segmentation-errors";
import { getSubjectPipelineMode } from "./subject-mode";
import { buildPersonCropArtifacts } from "./person-crop";

async function fetchUrlBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch failed ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function centerPointFromFaces(faces: Rect[], w: number, h: number): { x: number; y: number } {
  if (faces.length === 0) return { x: Math.floor(w / 2), y: Math.floor(h / 2) };
  const f = faces[0]!;
  return { x: Math.floor(f.x + f.width / 2), y: Math.floor(f.y + f.height / 2) };
}

function allowRawFallback(): boolean {
  const v = process.env.THUMBNAIL_ALLOW_RAW_SEGMENTATION_FALLBACK?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

function inputSegmentationKey(briefId: string, assetId: string): string {
  return `thumbnails/${briefId}/segmentation/${assetId}/input_for_segmentation.png`;
}

export interface SegmentAssetResult {
  id: string;
  provider: string;
  validationCode: string;
  degraded: boolean;
}

export async function segmentForegroundAsset(options: {
  briefId: string;
  assetId: string;
  assetType: "frame" | "photo";
  storagePath: string;
  onFallback: (code: string) => void;
}): Promise<SegmentAssetResult> {
  if (getSubjectPipelineMode() === "person_crop") {
    return segmentForegroundAssetPersonCrop(options);
  }
  return segmentForegroundAssetAlphaSegment(options);
}

async function segmentForegroundAssetPersonCrop(options: {
  briefId: string;
  assetId: string;
  assetType: "frame" | "photo";
  storagePath: string;
  onFallback: (code: string) => void;
}): Promise<SegmentAssetResult> {
  const { buffer: originalBuffer } = await getObjectBuffer({ key: options.storagePath });
  const { buffer: workBuffer } = await stripLetterboxPng(originalBuffer);
  const inputKey = inputSegmentationKey(options.briefId, options.assetId);
  await uploadBuffer({ key: inputKey, body: workBuffer, contentType: "image/png" });
  const imageUrl = await getDownloadUrl({ key: inputKey, expiresInSeconds: 3600 });

  const maskedKey = segmentationMaskedPngKey(options.briefId, options.assetId);
  const maskKey = segmentationMaskKey(options.briefId, options.assetId);

  const art = await buildPersonCropArtifacts({
    workBuffer,
    imageUrl,
    onFallback: options.onFallback,
  });

  await uploadBuffer({ key: maskedKey, body: art.maskedPng, contentType: "image/png" });
  await uploadBuffer({ key: maskKey, body: art.maskPng, contentType: "image/png" });

  const row = await prisma.thumbnailSegmentationResult.create({
    data: {
      briefId: options.briefId,
      assetId: options.assetId,
      assetType: options.assetType,
      maskedPngStorageKey: maskedKey,
      maskStorageKey: maskKey,
      faceBoundingBoxes: art.faceBoxes as unknown as object,
      subjectBbox: art.subjectBbox as unknown as object,
      provider: art.provider,
      validationCode: art.validationCode,
      degraded: art.degraded,
      subjectPipeline: "person_crop",
      cropRectSource: art.cropRectSource as unknown as object,
      detectorConfidence: art.detectorConfidence,
    },
  });

  return {
    id: row.id,
    provider: art.provider,
    validationCode: art.validationCode,
    degraded: art.degraded,
  };
}

async function segmentForegroundAssetAlphaSegment(options: {
  briefId: string;
  assetId: string;
  assetType: "frame" | "photo";
  storagePath: string;
  onFallback: (code: string) => void;
}): Promise<SegmentAssetResult> {
  const { buffer: originalBuffer } = await getObjectBuffer({ key: options.storagePath });

  const { buffer: workBuffer } = await stripLetterboxPng(originalBuffer);
  const inputKey = inputSegmentationKey(options.briefId, options.assetId);
  await uploadBuffer({ key: inputKey, body: workBuffer, contentType: "image/png" });
  const imageUrl = await getDownloadUrl({ key: inputKey, expiresInSeconds: 3600 });

  const maskedKey = segmentationMaskedPngKey(options.briefId, options.assetId);
  const maskKey = segmentationMaskKey(options.briefId, options.assetId);

  let maskedPng!: Buffer;
  let maskPng!: Buffer;
  let faceBoxes: Rect[] = [];
  let subjectBbox: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let provider = "rembg";
  let validationCode = "ok";
  let degraded = false;

  async function runSam2Path(): Promise<boolean> {
    if (!hasFalKey()) return false;
    try {
      let sam = await segmentWithSam2({ imageUrl });
      let maskBuf = await fetchUrlBuffer(sam.maskUrl);
      let maskedBuf = await fetchUrlBuffer(sam.maskedImageUrl);
      if (!sam.maskedIsRgbaCutout) {
        maskedBuf = await applyMaskAsAlpha(workBuffer, maskBuf);
      }
      maskedPng = maskedBuf;
      maskPng = maskBuf;
      const meta = await sharp(maskedPng).metadata();
      const w = meta.width ?? 640;
      const h = meta.height ?? 360;
      const q = await assessMaskQuality(maskPng, w, h);
      if (q.areaRatio < 0.1 || q.holeScore > 0.35) {
        const pt = centerPointFromFaces(await detectFacesInMaskedPng(maskedPng), w, h);
        try {
          sam = await sam2WithPointPrompt({ imageUrl, point: pt });
          maskBuf = await fetchUrlBuffer(sam.maskUrl);
          maskedBuf = await fetchUrlBuffer(sam.maskedImageUrl);
          if (!sam.maskedIsRgbaCutout) {
            maskedBuf = await applyMaskAsAlpha(workBuffer, maskBuf);
          }
          maskedPng = maskedBuf;
          maskPng = maskBuf;
        } catch {
          options.onFallback("segmentation_sam2_retry");
        }
      }
      faceBoxes = await detectFacesInMaskedPng(maskedPng);
      const meta2 = await sharp(maskedPng).metadata();
      const w2 = meta2.width ?? w;
      const h2 = meta2.height ?? h;
      subjectBbox =
        sam.boundingBox.width > 0 ? sam.boundingBox : faceBoxes[0] ?? { x: 0, y: 0, width: w2, height: h2 };

      const v = await validateSegmentationMaskedPng(maskedPng);
      if (!v.ok) {
        options.onFallback(`segmentation_sam2_invalid_${v.code}`);
        return false;
      }
      provider = "sam2";
      validationCode = v.code;
      return true;
    } catch {
      options.onFallback("segmentation_sam2");
      return false;
    }
  }

  if (await runSam2Path()) {
    // maskedPng set by SAM2 path
  } else {
    options.onFallback(hasFalKey() ? "segmentation_fallback_rembg_after_sam2" : "segmentation_rembg_no_fal");
    try {
      const rem = await segmentWithLocalAlphaFallback(workBuffer);
      maskedPng = await enhanceSubjectPng(rem.maskedPng);
      maskPng = rem.maskPng;
      provider = "rembg";
      faceBoxes = await detectFacesInMaskedPng(maskedPng);
      const meta = await sharp(maskedPng).metadata();
      const w = meta.width ?? 640;
      const h = meta.height ?? 360;
      subjectBbox = faceBoxes[0] ?? { x: 0, y: 0, width: w, height: h };

      const v = await validateSegmentationMaskedPng(maskedPng);
      if (!v.ok) {
        options.onFallback(`segmentation_rembg_invalid_${v.code}`);
        if (allowRawFallback()) {
          degraded = true;
          validationCode = `degraded_raw_fallback_${v.code}`;
          maskedPng = await sharp(workBuffer).png().toBuffer();
          const metaR = await sharp(maskedPng).metadata();
          const wr = metaR.width ?? w;
          const hr = metaR.height ?? h;
          maskPng = await sharp({
            create: { width: wr, height: hr, channels: 3, background: { r: 255, g: 255, b: 255 } },
          })
            .png()
            .toBuffer();
          provider = "none";
          faceBoxes = [];
          subjectBbox = { x: 0, y: 0, width: wr, height: hr };
        } else {
          throw new SegmentationError(
            v.code,
            `Segmentation invalid after rembg: ${v.code}${v.detail ? ` (${v.detail})` : ""}`,
            options.assetId
          );
        }
      } else {
        validationCode = v.code;
      }
    } catch (e) {
      if (e instanceof SegmentationError) throw e;
      options.onFallback("segmentation_rembg");
      if (allowRawFallback()) {
        degraded = true;
        validationCode = "degraded_raw_fallback_rembg_throw";
        maskedPng = await sharp(workBuffer).png().toBuffer();
        const metaR = await sharp(maskedPng).metadata();
        const wr = metaR.width ?? 640;
        const hr = metaR.height ?? 360;
        maskPng = await sharp({
          create: { width: wr, height: hr, channels: 3, background: { r: 255, g: 255, b: 255 } },
        })
          .png()
          .toBuffer();
        provider = "none";
        faceBoxes = [];
        subjectBbox = { x: 0, y: 0, width: wr, height: hr };
      } else {
        throw new SegmentationError(
          "segmentation_rembg_failed",
          e instanceof Error ? e.message : String(e),
          options.assetId
        );
      }
    }
  }

  await uploadBuffer({ key: maskedKey, body: maskedPng, contentType: "image/png" });
  await uploadBuffer({ key: maskKey, body: maskPng, contentType: "image/png" });

  const row = await prisma.thumbnailSegmentationResult.create({
    data: {
      briefId: options.briefId,
      assetId: options.assetId,
      assetType: options.assetType,
      maskedPngStorageKey: maskedKey,
      maskStorageKey: maskKey,
      faceBoundingBoxes: faceBoxes as unknown as object,
      subjectBbox: subjectBbox as unknown as object,
      provider,
      validationCode,
      degraded,
      subjectPipeline: "alpha_segment",
      cropRectSource: undefined,
      detectorConfidence: null,
    },
  });

  return { id: row.id, provider, validationCode, degraded };
}

export async function segmentAllForegroundAssets(options: {
  briefId: string;
  assets: Array<{ asset_id: string; asset_type: "frame" | "photo"; storage_path: string }>;
  onFallback: (code: string) => void;
}): Promise<SegmentAssetResult[]> {
  const out: SegmentAssetResult[] = [];
  for (const a of options.assets) {
    out.push(
      await segmentForegroundAsset({
        briefId: options.briefId,
        assetId: a.asset_id,
        assetType: a.asset_type,
        storagePath: a.storage_path,
        onFallback: options.onFallback,
      })
    );
  }
  return out;
}
