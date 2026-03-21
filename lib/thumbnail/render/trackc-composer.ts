import crypto from "crypto";
import sharp from "sharp";
import type { ThumbnailVariantType } from "../contracts/ThumbnailBrief";
import { renderThumbnailVariantImage } from "./render-variant";

export const TRACKC_TEMPLATE_VERSION = "trackc-template-pack-v1";
export const TRACKC_RENDERER_VERSION = "trackc-renderer-v1";
export const TRACKC_LUT_VERSION = "trackc-lut-pack-v1";

export type TrackCExportFormat = "youtube" | "instagram" | "linkedin";

export interface TrackCComposeInput {
  variantType: ThumbnailVariantType;
  sourceImagePath: string;
  headlineText: string;
  subText?: string;
  archetype: string;
  colourTemperature?: "warm" | "neutral" | "cool";
  contrastLevel?: "low" | "medium" | "high";
  fontFamily?: string;
  fontWeight?: string;
  textSizeRatio?: number;
  backgroundTreatment?: "solid" | "blur";
  renderTextColour?: "white" | "black";
  sourceFrameId?: string | null;
}

function pickTemplateId(archetype: string): string {
  const allowed = new Set([
    "face_forward",
    "text_dominant",
    "split_panel",
    "cinematic_wide",
    "product_focus",
    "curiosity_gap",
  ]);
  return allowed.has(archetype) ? archetype : "text_dominant";
}

function pickLut(colourTemperature?: "warm" | "neutral" | "cool"): {
  lutId: string;
  intensity: number;
  matrix: [[number, number, number], [number, number, number], [number, number, number]];
} {
  if (colourTemperature === "warm") {
    return {
      lutId: "lut_warm_v1",
      intensity: 0.45,
      matrix: [
        [1.08, 0.03, 0.0],
        [0.01, 1.0, 0.0],
        [0.0, 0.02, 0.92],
      ],
    };
  }
  if (colourTemperature === "cool") {
    return {
      lutId: "lut_cool_v1",
      intensity: 0.45,
      matrix: [
        [0.93, 0.02, 0.01],
        [0.0, 1.0, 0.01],
        [0.01, 0.03, 1.08],
      ],
    };
  }
  return {
    lutId: "lut_neutral_v1",
    intensity: 0.2,
    matrix: [
      [1.0, 0.0, 0.0],
      [0.0, 1.0, 0.0],
      [0.0, 0.0, 1.0],
    ],
  };
}

function manifestHash(input: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

async function applyLut(baseBuffer: Buffer, lut: ReturnType<typeof pickLut>): Promise<Buffer> {
  if (lut.intensity <= 0) return baseBuffer;
  const t = Math.max(0, Math.min(1, lut.intensity));
  const identity: [[number, number, number], [number, number, number], [number, number, number]] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const mixed: [[number, number, number], [number, number, number], [number, number, number]] = [
    [
      identity[0][0] * (1 - t) + lut.matrix[0][0] * t,
      identity[0][1] * (1 - t) + lut.matrix[0][1] * t,
      identity[0][2] * (1 - t) + lut.matrix[0][2] * t,
    ],
    [
      identity[1][0] * (1 - t) + lut.matrix[1][0] * t,
      identity[1][1] * (1 - t) + lut.matrix[1][1] * t,
      identity[1][2] * (1 - t) + lut.matrix[1][2] * t,
    ],
    [
      identity[2][0] * (1 - t) + lut.matrix[2][0] * t,
      identity[2][1] * (1 - t) + lut.matrix[2][1] * t,
      identity[2][2] * (1 - t) + lut.matrix[2][2] * t,
    ],
  ];
  return sharp(baseBuffer).recomb(mixed).png().toBuffer();
}

function toFormats(baseBuffer: Buffer): Promise<Record<TrackCExportFormat, Buffer>> {
  return Promise.all([
    Promise.resolve(baseBuffer),
    // Preserve text-safe region by avoiding aggressive square center-crop.
    sharp(baseBuffer)
      .resize(1080, 1080, { fit: "contain", position: "center", background: { r: 0, g: 0, b: 0, alpha: 1 } })
      .png()
      .toBuffer(),
    // Use contain for linkedin ratio to preserve full text region and avoid bar clipping.
    sharp(baseBuffer)
      .resize(1200, 628, { fit: "contain", position: "center", background: { r: 0, g: 0, b: 0, alpha: 1 } })
      .png()
      .toBuffer(),
  ]).then(([youtube, instagram, linkedin]) => ({ youtube, instagram, linkedin }));
}

export async function composeTrackCVariant(input: TrackCComposeInput) {
  const templateId = pickTemplateId(input.archetype);
  const lut = pickLut(input.colourTemperature);

  const layout = {
    templateId,
    templateVersion: TRACKC_TEMPLATE_VERSION,
    variantType: input.variantType,
    sourceFrameId: input.sourceFrameId ?? null,
    layers: {
      image: { fit: "cover", anchor: "center" },
      text: {
        fontFamily: input.fontFamily ?? "Inter",
        fontWeight: input.fontWeight ?? "bold",
        textSizeRatio: input.textSizeRatio ?? 0.6,
      },
      background: { treatment: input.backgroundTreatment ?? "blur" },
      colour_grade: { lutId: lut.lutId, intensity: lut.intensity },
    },
  };

  const base = await renderThumbnailVariantImage({
    sourceImagePath: input.sourceImagePath,
    headlineText: input.headlineText,
    subText: input.subText,
    variantType: input.variantType,
    backgroundTreatmentOverride: input.backgroundTreatment,
    textSizeRatioOverride: input.textSizeRatio,
    fontFamilyOverride: input.fontFamily,
    fontWeightOverride: input.fontWeight,
    renderTextColourOverride: input.renderTextColour,
    colourTemperatureOverride: input.colourTemperature,
    contrastLevelOverride: input.contrastLevel,
  });

  const manifest = {
    canvas: { width: 1280, height: 720, format: "png" },
    template: { id: templateId, version: TRACKC_TEMPLATE_VERSION },
    layers: layout.layers,
    quality: {
      measuredContrastRatio: base.contrastRatioUsed,
      fallbackPath: base.contrastFallbackPath,
      extensionUsed: base.extensionUsed,
    },
    versions: {
      renderer: TRACKC_RENDERER_VERSION,
      templates: TRACKC_TEMPLATE_VERSION,
      luts: TRACKC_LUT_VERSION,
    },
  };

  const lutApplied = await applyLut(base.buffer, lut);
  const outputs = await toFormats(lutApplied);
  const hash = manifestHash(manifest);

  return {
    manifest,
    manifestHash: hash,
    templateId,
    templateVersion: TRACKC_TEMPLATE_VERSION,
    lutId: lut.lutId,
    lutIntensity: lut.intensity,
    contrastRatio: base.contrastRatioUsed,
    extensionUsed: base.extensionUsed,
    extensionQuality: base.extensionUsed ? "applied" : "skipped",
    renderTextColour: base.renderTextColour,
    backgroundTreatment: base.backgroundTreatment,
    outputs,
  };
}
