/**
 * Multi-image thumbnail composition via Google Gemini API.
 * Sends foreground + background images with explicit roles so Gemini composes
 * them naturally (preserving faces) instead of template-pasting.
 * Callers should pass original-resolution image buffers (no downscaling).
 */
import { GoogleGenAI, createPartFromBase64, createPartFromText, createUserContent, Modality } from "@google/genai";
import { getStylePromptPrefix } from "./styles";

/** Nano Banana: native image generation supported for generateContent. */
const DEFAULT_MODEL = "gemini-2.5-flash-image";
const COMPOSE_ASPECT_RATIO = "16:9";
const COMPOSE_IMAGE_SIZE = "2K";
/** Wait 1 minute before retry after rate limit or transient failure. */
const RETRY_DELAY_MS = 60_000;

export interface GeminiComposeOptions {
  /** Foreground image(s), e.g. person. First is primary. */
  foregroundImages: Buffer[];
  /** Background image(s), e.g. screen. First is primary. */
  backgroundImages: Buffer[];
  /** Headline or theme for the thumbnail. */
  headline: string;
  /** Optional style id (professional, animated, techie, minimal, bold). */
  style?: string;
  /** Override model (default: gemini-2.0-flash-exp). */
  model?: string;
}

/**
 * Build the composition prompt: explicit foreground/background roles so the model
 * blends naturally and preserves faces.
 */
function buildComposePrompt(headline: string, style?: string): string {
  const stylePhrase = style ? getStylePromptPrefix(style) : "";
  return [
    "Create a single thumbnail image (16:9) that combines the images I provided.",
    "The FIRST image(s) are the FOREGROUND (person/subject). The NEXT image(s) are the BACKGROUND (e.g. screen or scene).",
    "Place the foreground subject naturally in front of or over the background. Blend them so it looks like one coherent scene, not pasted.",
    "Preserve all faces and people exactly as they appear in the foreground image(s). Do not alter or redraw faces.",
    stylePhrase,
    `Theme or headline for the thumbnail: ${headline.trim()}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Generate one composed thumbnail from foreground + background images using Gemini.
 * Returns the PNG buffer, or null if the API is not configured or the call fails.
 */
export async function generateComposedThumbnail(
  options: GeminiComposeOptions
): Promise<Buffer | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = options.model ?? process.env.GEMINI_IMAGE_MODEL?.trim() ?? DEFAULT_MODEL;
  const prompt = buildComposePrompt(options.headline, options.style);

  // Order: prompt text, then foreground image(s), then background image(s)
  const parts = [createPartFromText(prompt)];

  for (const buf of options.foregroundImages) {
    parts.push(createPartFromBase64(buf.toString("base64"), "image/png"));
  }
  for (const buf of options.backgroundImages) {
    parts.push(createPartFromBase64(buf.toString("base64"), "image/png"));
  }

  const contents = createUserContent(parts);

  const foregroundNames = options.foregroundImages.map((_, i) => `foreground_${i + 1}.png`);
  const backgroundNames = options.backgroundImages.map((_, i) => `background_${i + 1}.png`);
  const imageNames = [...foregroundNames, ...backgroundNames];
  console.log("[Gemini compose] Images sent:", imageNames.join(", "));
  console.log("[Gemini compose] Prompt:", prompt);

  const callApi = async (): Promise<Buffer | null> => {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        responseModalities: [Modality.TEXT, Modality.IMAGE],
        imageConfig: {
          aspectRatio: COMPOSE_ASPECT_RATIO,
          imageSize: COMPOSE_IMAGE_SIZE,
        },
      },
    });

    const candidate = response.candidates?.[0];
    const content = candidate?.content;
    if (!content?.parts?.length) return null;

    for (const part of content.parts) {
      if (part.inlineData?.data) {
        const buf = Buffer.from(part.inlineData.data, "base64");
        if (buf.length > 0) return buf;
      }
    }
    return null;
  };

  try {
    return await callApi();
  } catch (e) {
    console.warn("Gemini compose thumbnail failed, waiting 1 minute before retry", e);
  }

  try {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return await callApi();
  } catch (e) {
    console.warn("Gemini compose thumbnail retry failed", e);
    return null;
  }
}

/**
 * Whether Gemini composition is available (key set and provider is gemini).
 */
export function isGeminiComposeAvailable(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  const provider = (process.env.THUMBNAIL_COMPOSE_PROVIDER ?? "sharp").toLowerCase().trim();
  return Boolean(key && provider === "gemini");
}
