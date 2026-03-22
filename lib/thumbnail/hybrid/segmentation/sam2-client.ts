import { fal } from "@fal-ai/client";

import type { Rect } from "../../contracts/ThumbnailBriefHybrid";
import { configureFal, hasFalKey } from "../fal-config";

/** fal catalog: auto mask from full image (default primary path). */
export const FAL_SAM2_AUTO_SEGMENT_DEFAULT = "fal-ai/sam2/auto-segment";
/** fal catalog: point/box prompts; output `image` (segmented cutout). */
export const FAL_SAM2_IMAGE_DEFAULT = "fal-ai/sam2/image";

export interface Sam2Result {
  maskedImageUrl: string;
  maskUrl: string;
  boundingBox: Rect;
  /** When true, maskedImageUrl is a cutout; when false, both URLs may point to mask-only (auto-segment). */
  maskedIsRgbaCutout: boolean;
}

function asRect(v: unknown): Rect {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const n = (x: unknown) => (typeof x === "number" ? x : Number(x));
  return {
    x: n(o.x ?? o.left ?? 0),
    y: n(o.y ?? o.top ?? 0),
    width: n(o.width ?? o.w ?? 0),
    height: n(o.height ?? o.h ?? 0),
  };
}

function pickImageUrl(obj: unknown): string {
  if (!obj || typeof obj !== "object") return "";
  const u = obj as { url?: string };
  return typeof u.url === "string" ? u.url : "";
}

/**
 * Normalize fal SAM2 responses (auto-segment vs interactive image).
 * @see https://fal.ai/models/fal-ai/sam2/auto-segment/api
 * @see https://fal.ai/models/fal-ai/sam2/image/api
 */
export function normalizeSam2Response(raw: unknown): Sam2Result {
  const root = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data = (root.data ?? root.output ?? root) as Record<string, unknown>;

  const combined = data.combined_mask as { url?: string } | undefined;
  const imageOut = data.image as { url?: string } | undefined;
  const maskedUrl = pickImageUrl(imageOut);
  const combinedUrl = pickImageUrl(combined);

  const bbox = data.bbox ?? data.bounding_box ?? data.box;

  if (maskedUrl) {
    return {
      maskedImageUrl: maskedUrl,
      maskUrl: combinedUrl || maskedUrl,
      boundingBox: asRect(bbox),
      maskedIsRgbaCutout: true,
    };
  }

  if (combinedUrl) {
    return {
      maskedImageUrl: combinedUrl,
      maskUrl: combinedUrl,
      boundingBox: asRect(bbox),
      maskedIsRgbaCutout: false,
    };
  }

  const legacyMasked =
    (typeof data.masked_image_url === "string" && data.masked_image_url) ||
    (typeof data.maskedImageUrl === "string" && data.maskedImageUrl) ||
    "";
  const legacyMask =
    (typeof data.mask_url === "string" && data.mask_url) ||
    (typeof data.maskUrl === "string" && data.maskUrl) ||
    legacyMasked;

  return {
    maskedImageUrl: legacyMasked,
    maskUrl: legacyMask,
    boundingBox: asRect(bbox),
    maskedIsRgbaCutout: Boolean(legacyMasked && legacyMask && legacyMasked !== legacyMask),
  };
}

function autoModel(): string {
  return process.env.FAL_SAM2_AUTO_MODEL?.trim() || process.env.FAL_SAM2_MODEL?.trim() || FAL_SAM2_AUTO_SEGMENT_DEFAULT;
}

function imageModel(): string {
  return process.env.FAL_SAM2_IMAGE_MODEL?.trim() || FAL_SAM2_IMAGE_DEFAULT;
}

export async function segmentWithSam2(input: { imageUrl: string }): Promise<Sam2Result> {
  if (!hasFalKey()) throw new Error("FAL_KEY not configured");
  configureFal();
  const model = autoModel();
  const result = await fal.subscribe(model, {
    input: {
      image_url: input.imageUrl,
      output_format: "png",
    },
    logs: false,
  });
  const normalized = normalizeSam2Response(result);
  if (!normalized.maskedImageUrl) throw new Error("SAM2 returned no image URL");
  return normalized;
}

export async function sam2WithPointPrompt(input: {
  imageUrl: string;
  point: { x: number; y: number };
}): Promise<Sam2Result> {
  if (!hasFalKey()) throw new Error("FAL_KEY not configured");
  configureFal();
  const model = imageModel();
  const result = await fal.subscribe(model, {
    input: {
      image_url: input.imageUrl,
      output_format: "png",
      prompts: [{ x: Math.round(input.point.x), y: Math.round(input.point.y), label: 1 as const }],
    },
    logs: false,
  });
  const normalized = normalizeSam2Response(result);
  if (!normalized.maskedImageUrl) throw new Error("SAM2 point retry returned no image URL");
  return normalized;
}
