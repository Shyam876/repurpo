import sharp from "sharp";

import { escapeXml, wrapText } from "../canvas-utils";
import { HYBRID_FONT_STACK, fontWeightToCss } from "../fonts";
import type { TextColours } from "../select-colours";

export interface TextRenderConfig {
  headline: string;
  sub_text?: string;
  text_zone: { x: number; y: number; width: number; height: number };
  font_family: string;
  font_weight: "regular" | "bold" | "black";
  text_template: string;
  canvas_width: number;
  canvas_height: number;
  text_colours: TextColours;
}

type TemplateFn = (config: TextRenderConfig) => Promise<Buffer>;

const boldBottomBar: TemplateFn = async (config) => {
  const stack = HYBRID_FONT_STACK[config.font_family] ?? HYBRID_FONT_STACK["Montserrat"]!;
  const fw = fontWeightToCss(config.font_weight);
  const lines = wrapText(config.headline, 18);
  const fontSize = 52;
  const lineHeight = 62;
  const startY = config.text_zone.y + 24;
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${config.text_zone.x + 24}" y="${startY + i * lineHeight}">${escapeXml(line)}</tspan>`
    )
    .join("");
  const svg = `
<svg width="${config.canvas_width}" height="${config.canvas_height}">
  <rect x="${config.text_zone.x}" y="${config.text_zone.y}" width="${config.text_zone.width}" height="${config.text_zone.height}" fill="${config.text_colours.backing === "transparent" ? "none" : config.text_colours.backing}"/>
  <text font-family="${stack}" font-weight="${fw}" font-size="${fontSize}" fill="${config.text_colours.primary}">${tspans}</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
};

const minimalClean: TemplateFn = async (config) => {
  const stack = HYBRID_FONT_STACK[config.font_family] ?? HYBRID_FONT_STACK["Montserrat"]!;
  const fw = fontWeightToCss(config.font_weight);
  const svg = `
<svg width="${config.canvas_width}" height="${config.canvas_height}">
  <text x="${config.text_zone.x + 32}" y="${config.text_zone.y + 80}" font-family="${stack}" font-weight="${fw}" font-size="48" fill="${config.text_colours.primary}">${escapeXml(config.headline)}</text>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
};

export const TEXT_TEMPLATES: Record<string, { id: string; render: TemplateFn }> = {
  bold_bottom_bar: { id: "bold_bottom_bar", render: boldBottomBar },
  clean_floating_left: { id: "clean_floating_left", render: minimalClean },
  split_colour_word: { id: "split_colour_word", render: boldBottomBar },
  large_number_callout: { id: "large_number_callout", render: boldBottomBar },
  minimal_clean: { id: "minimal_clean", render: minimalClean },
  question_format: { id: "question_format", render: boldBottomBar },
  stacked_contrast: { id: "stacked_contrast", render: boldBottomBar },
  emoji_accent: { id: "emoji_accent", render: boldBottomBar },
};
