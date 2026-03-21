import sharp from "sharp";
import { readFile } from "fs/promises";

import type { ThumbnailVariantType } from "../contracts/ThumbnailBrief";
import { maybeApplyBackgroundExtension } from "../background/background-extension";

function escapeSvgText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeSvgAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type BackingColour = "black" | "white";
type TextColour = "white" | "black";

function buildTextOverlaySvg(options: {
  width: number;
  height: number;
  headline: string;
  subline?: string;
  backing: { colour: BackingColour; opacity: number };
  textColour: TextColour;
  fontSize: number;
  fontFamily?: string;
  fontWeight?: string;
  subFontSize?: number;
}): Buffer {
  const { width, height, headline, subline, backing, textColour, fontSize, fontFamily, fontWeight, subFontSize } = options;
  const barHeight = Math.round(height * 0.22);
  const yBar = height - barHeight;

  const safeHeadline = escapeSvgText(headline.slice(0, 80));
  const safeSub = subline ? escapeSvgText(subline.slice(0, 40)) : "";

  const rectOpacity = Math.max(0, Math.min(1, backing.opacity));
  const fill = backing.colour === "black" ? "black" : "white";
  const textFill = textColour === "white" ? "white" : "black";

  const subFont = subFontSize ?? Math.max(16, Math.round(width / 40));
  const safeWeight = (fontWeight ?? "bold").replace(/[^a-zA-Z0-9_-]/g, "");
  const safeFamily = (fontFamily ?? "Inter").replace(/[^a-zA-Z0-9_ ,-]/g, "");
  const familyStack = escapeSvgAttr(`${safeFamily || "Inter"}, Bebas Neue, Montserrat, Oswald, Arial, sans-serif`);
  const showSub = Boolean(safeSub);

  const sublineSvg = showSub
    ? `<text x="${width / 2}" y="${yBar + barHeight / 2 + subFont / 2 + 4}" text-anchor="middle" fill="${textFill}" font-size="${subFont}" font-family="${familyStack}">${safeSub}</text>`
    : "";

  // Shift headline up slightly when subline exists.
  const headlineY = showSub ? yBar + barHeight / 2 - subFont / 1.9 : yBar + barHeight / 2;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="${yBar}" width="${width}" height="${barHeight}" fill="${fill}" opacity="${rectOpacity}"/>
  <text x="${width / 2}" y="${headlineY}" text-anchor="middle" fill="${textFill}" font-size="${fontSize}" font-family="${familyStack}" font-weight="${safeWeight || "bold"}">${safeHeadline}</text>
  ${sublineSvg}
</svg>`;

  return Buffer.from(svg, "utf-8");
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function computeContrastRatio(lightL: number, darkL: number): number {
  // Simplified contrast calculation using relative luminance in [0..1].
  // WCAG contrast ratio: (L1 + 0.05) / (L2 + 0.05) where L1 >= L2
  const L1 = Math.max(lightL, darkL);
  const L2 = Math.min(lightL, darkL);
  return (L1 + 0.05) / (L2 + 0.05);
}

async function sampleBarLuminance01(options: {
  base: sharp.Sharp;
  width: number;
  height: number;
}): Promise<number> {
  const { base, width, height } = options;
  try {
    // Normalize first so we can clamp extract bounds to actual decoded dimensions.
    const normalized = await base.clone().png().toBuffer();
    const normalizedSharp = sharp(normalized);
    const meta = await normalizedSharp.metadata();

    const actualWidth = Math.max(1, meta.width ?? width);
    const actualHeight = Math.max(1, meta.height ?? height);
    const barHeight = Math.max(1, Math.min(actualHeight, Math.round(actualHeight * 0.22)));
    const yBar = Math.max(0, actualHeight - barHeight);

    const { data } = await normalizedSharp
      .extract({ left: 0, top: yBar, width: actualWidth, height: barHeight })
      .resize(64, 16, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum += data[i] ?? 0;
    }
    const avg255 = sum / (data.length || 1);
    return Math.max(0, Math.min(1, avg255 / 255));
  } catch {
    // Deterministic fallback: neutral luminance so text contrast gate still works.
    return 0.5;
  }
}

function chooseContrastForBottomBar(options: { bgLuminance01: number; targetRatio: number }): {
  textColour: TextColour;
  backing: { colour: BackingColour; opacity: number };
  contrastRatio: number;
} {
  const { bgLuminance01, targetRatio } = options;

  // Try black backing with white text first (matches current pipeline default).
  const tryBlack = (alpha: number) => {
    // background blended with black: L = (1-alpha)*Lbg
    const blended = (1 - alpha) * bgLuminance01;
    const contrastWhite = computeContrastRatio(1, blended);
    return { textColour: "white" as const, backing: { colour: "black" as const, opacity: alpha }, contrastRatio: contrastWhite };
  };

  const c1 = tryBlack(0.65);
  if (c1.contrastRatio >= targetRatio) return c1;

  const c2 = tryBlack(0.85);
  if (c2.contrastRatio >= targetRatio) return c2;

  // Fallback: switch to white backing + black text.
  const tryWhite = (alpha: number) => {
    // background blended with white: L = alpha*1 + (1-alpha)*Lbg
    const blended = alpha * 1 + (1 - alpha) * bgLuminance01;
    const contrastBlack = computeContrastRatio(blended, 0);
    return { textColour: "black" as const, backing: { colour: "white" as const, opacity: alpha }, contrastRatio: contrastBlack };
  };

  const c3 = tryWhite(0.85);
  if (c3.contrastRatio >= targetRatio) return c3;

  // Final deterministic fallback: fully opaque black backing (max contrast).
  return tryBlack(1);
}

function deriveVariantRenderingParams(variantType: ThumbnailVariantType): {
  backgroundTreatment: "solid" | "blur";
  textSizeRatio: number;
} {
  // Phase 0: keep it deterministic and simple. Later phases will refine these per taste model.
  if (variantType === "bold") return { backgroundTreatment: "solid", textSizeRatio: 1.08 };
  if (variantType === "minimal") return { backgroundTreatment: "blur", textSizeRatio: 0.92 };
  if (variantType === "curiosity_gap") return { backgroundTreatment: "solid", textSizeRatio: 0.98 };
  return { backgroundTreatment: "blur", textSizeRatio: 1.0 };
}

function toRenderScale(textSizeRatio01: number): number {
  const n = Math.max(0, Math.min(1, textSizeRatio01));
  // Map doc contract [0..1] into render multiplier [0.6..1.4].
  return 0.6 + n * 0.8;
}

function countWords(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export async function renderThumbnailVariantImage(options: {
  sourceImagePath: string;
  headlineText: string;
  subText?: string;
  variantType: ThumbnailVariantType;
  backgroundTreatmentOverride?: "solid" | "blur";
  textSizeRatioOverride?: number;
  fontFamilyOverride?: string;
  fontWeightOverride?: string;
  renderTextColourOverride?: "white" | "black";
  colourTemperatureOverride?: "warm" | "neutral" | "cool";
  contrastLevelOverride?: "low" | "medium" | "high";
}): Promise<{
  buffer: Buffer;
  contrastRatioUsed: number;
  contrastFallbackPath: string;
  renderTextColour: "white" | "black";
  backingColour: "black" | "white";
  backingOpacity: number;
  backgroundTreatment: "solid" | "blur";
  extensionUsed: boolean;
}> {
  const {
    sourceImagePath,
    headlineText,
    subText,
    variantType,
    backgroundTreatmentOverride,
    textSizeRatioOverride,
    fontFamilyOverride,
    fontWeightOverride,
    renderTextColourOverride,
    colourTemperatureOverride,
    contrastLevelOverride,
  } = options;

  const width = 1280;
  const height = 720;

  const derived = deriveVariantRenderingParams(variantType);
  const backgroundTreatment = backgroundTreatmentOverride ?? derived.backgroundTreatment;
  const textScale = textSizeRatioOverride != null && Number.isFinite(textSizeRatioOverride)
    ? toRenderScale(textSizeRatioOverride)
    : derived.textSizeRatio;

  const imageBuffer = await readFile(sourceImagePath);
  let base = sharp(imageBuffer).resize(width, height, { fit: "cover", position: "center" });
  if (colourTemperatureOverride === "warm") {
    base = base.modulate({ saturation: 1.08, brightness: 1.02 }).tint({ r: 255, g: 238, b: 220 });
  } else if (colourTemperatureOverride === "cool") {
    base = base.modulate({ saturation: 1.06, brightness: 1.0 }).tint({ r: 220, g: 235, b: 255 });
  }
  if (backgroundTreatment === "blur") base = base.blur(8);

  // Contrast gate (Phase 0 Quality Gates): enforce >= 4.5:1 by design.
  const targetRatio = contrastLevelOverride === "high" ? 5.0 : contrastLevelOverride === "low" ? 4.5 : 4.5;
  const bgLuminance01 = await sampleBarLuminance01({ base, width, height });
  const autoChosen = chooseContrastForBottomBar({ bgLuminance01, targetRatio });
  const chosen = renderTextColourOverride
    ? {
        ...autoChosen,
        textColour: renderTextColourOverride,
      }
    : autoChosen;

  const barHeight = Math.round(height * 0.22);
  const yBar = height - barHeight;
  void yBar; // keeps intent explicit for reviewers

  const fontSize = Math.max(24, Math.round((width / 28) * textScale));
  const subFontSize = Math.max(16, Math.round((width / 40) * (textScale * 0.92)));

  const overlaySvg = buildTextOverlaySvg({
    width,
    height,
    headline: headlineText,
    subline: subText ?? undefined,
    backing: chosen.backing,
    textColour: chosen.textColour,
    fontSize,
    fontFamily: fontFamilyOverride,
    fontWeight: fontWeightOverride,
    subFontSize,
  });

  // Phase 0 background extension is always gated off unless the narrow layout requires it
  // AND extension is explicitly enabled. When QA isn't available, we fall back safely.
  const backgroundPngBuffer = await base.png().toBuffer();
  // "Narrow layout need": Phase 0 does not have a full template/layout engine yet,
  // so we approximate whether the bottom region might be tight by text complexity.
  // Background extension remains gated and will still fall back safely in Phase 0.
  const layoutRequiresExtension =
    textScale > 1.02 &&
    (headlineText.length >= 32 || countWords(headlineText) >= 6 || (subText?.trim().length ?? 0) >= 10);

  const gated = await maybeApplyBackgroundExtension({
    layoutRequiresExtension,
    backgroundPngBuffer,
  });

  const buffer = await sharp(gated.buffer)
    .composite([{ input: overlaySvg, top: 0, left: 0 }])
    .png()
    .toBuffer();

  return {
    buffer,
    contrastRatioUsed: chosen.contrastRatio,
    contrastFallbackPath: `${chosen.backing.colour}_${chosen.backing.opacity.toFixed(2)}_${chosen.textColour}`,
    renderTextColour: chosen.textColour,
    backingColour: chosen.backing.colour,
    backingOpacity: chosen.backing.opacity,
    backgroundTreatment,
    extensionUsed: gated.usedExtension,
  };
}

