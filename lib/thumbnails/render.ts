/**
 * Thumbnail and poster image rendering: resize frame + optional text overlay.
 * Day 8 Task 3 — see docs/day8_tasks.md.
 * Uses Sharp for resize/composite; text overlay via SVG.
 */
import sharp from "sharp";
import { readFile } from "fs/promises";

/** Escape text for use inside SVG (avoid breaking XML or injection). */
function escapeSvgText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build an SVG that draws a semi-transparent bar with headline text at the bottom.
 * Width/height should match the target image so we can composite 1:1.
 */
function buildTextOverlaySvg(options: {
  width: number;
  height: number;
  headline: string;
  /** Optional second line (e.g. CTA) */
  subline?: string;
}): Buffer {
  const { width, height, headline, subline } = options;
  const barHeight = Math.round(height * 0.22);
  const yBar = height - barHeight;
  const fontSize = Math.max(24, Math.round(width / 28));
  const subFontSize = Math.max(16, Math.round(width / 40));
  const safeHeadline = escapeSvgText(headline.slice(0, 80));
  const safeSubline = subline ? escapeSvgText(subline.slice(0, 40)) : "";

  const sublineSvg = safeSubline
    ? `<text x="${width / 2}" y="${yBar + barHeight / 2 + subFontSize + 4}" text-anchor="middle" fill="white" font-size="${subFontSize}" font-family="Arial, sans-serif">${safeSubline}</text>`
    : "";

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="${yBar}" width="${width}" height="${barHeight}" fill="black" opacity="0.65"/>
  <text x="${width / 2}" y="${yBar + barHeight / 2 - (safeSubline ? subFontSize : 0)}" text-anchor="middle" fill="white" font-size="${fontSize}" font-family="Arial, sans-serif" font-weight="bold">${safeHeadline}</text>
  ${sublineSvg}
</svg>`;

  return Buffer.from(svg, "utf-8");
}

/**
 * Render a thumbnail image: resize source frame to 1280x720 and overlay headline.
 * Writes PNG to outputPath.
 */
export async function renderThumbnailImage(options: {
  sourceImagePath: string;
  headline: string;
  outputPath: string;
  width?: number;
  height?: number;
}): Promise<void> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;

  const imageBuffer = await readFile(options.sourceImagePath);
  const overlaySvg = buildTextOverlaySvg({
    width,
    height,
    headline: options.headline,
  });

  await sharp(imageBuffer)
    .resize(width, height, { fit: "cover", position: "center" })
    .composite([{ input: overlaySvg, top: 0, left: 0 }])
    .png()
    .toFile(options.outputPath);
}

/**
 * Render a poster image: resize source frame to target size and overlay headline + optional CTA.
 * Writes PNG to outputPath.
 */
export async function renderPosterImage(options: {
  sourceImagePath: string;
  headline: string;
  cta?: string;
  outputPath: string;
  width: number;
  height: number;
}): Promise<void> {
  const { width, height } = options;

  const imageBuffer = await readFile(options.sourceImagePath);
  const overlaySvg = buildTextOverlaySvg({
    width,
    height,
    headline: options.headline,
    subline: options.cta,
  });

  await sharp(imageBuffer)
    .resize(width, height, { fit: "cover", position: "center" })
    .composite([{ input: overlaySvg, top: 0, left: 0 }])
    .png()
    .toFile(options.outputPath);
}
