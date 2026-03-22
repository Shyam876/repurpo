import sharp from "sharp";

import { TEXT_TEMPLATES } from "./templates/index";
import type { TextRenderConfig } from "./templates/index";
import { selectTextColours } from "./select-colours";

export async function pickTextColoursFromComposite(
  compositeBuffer: Buffer,
  textZone: TextRenderConfig["text_zone"],
  dominantPalette: string[]
): Promise<TextRenderConfig["text_colours"]> {
  const candidates = [
    "#ffffff",
    "#0a0a0a",
    "#ffdd00",
    ...(dominantPalette.length ? dominantPalette.slice(0, 4) : []),
  ];
  return selectTextColours({
    compositeBuffer,
    textZone,
    candidates,
  });
}

export async function renderTextLayer(config: TextRenderConfig): Promise<Buffer> {
  const tpl = TEXT_TEMPLATES[config.text_template]?.render ?? TEXT_TEMPLATES.minimal_clean!.render;
  return tpl(config);
}

export async function compositeTextOnImage(options: {
  baseBuffer: Buffer;
  textLayerBuffer: Buffer;
}): Promise<Buffer> {
  return sharp(options.baseBuffer)
    .composite([{ input: options.textLayerBuffer, blend: "over" }])
    .jpeg({ quality: 95 })
    .toBuffer();
}
