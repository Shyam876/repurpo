/**
 * Styled thumbnails/posters via fal.ai image-to-image (YouTube thumbnail model).
 * When FAL_KEY is set, use this to produce catchy images from a key frame + headline.
 * Preserves purpose by using the actual video frame as input.
 * Priority 2: optional style (professional, animated, techie, minimal, bold) prefixes the prompt.
 */
import { fal } from "@fal-ai/client";
import { buildStyledPrompt, PROMPT_PRESERVE_SUBJECTS_LEAD } from "./styles";

const FAL_MODEL = "fal-ai/image-editing/youtube-thumbnails";
const FAL_PROMPT_MAX_LENGTH = 200;
/** Lower LoRA scale when preserving subjects so the model changes the image less (default is 0.5). */
const FAL_LORA_SCALE_PRESERVE = 0.35;

export interface StyledThumbnailOptions {
  /** Image buffer (e.g. key frame PNG). */
  imageBuffer: Buffer;
  /** Headline/text to include in the thumbnail. */
  prompt: string;
  /** Optional second line (e.g. CTA for posters). */
  subline?: string;
  /** Optional style id; when set, style phrase is prepended to prompt (Priority 2). */
  style?: string;
  /** When true, prepend instruction to preserve people/objects and only change background, lighting, filters. */
  preserveSubjects?: boolean;
}

/**
 * Generate a styled thumbnail/poster image using fal.ai youtube-thumbnails model.
 * Uploads the frame to fal, runs the model with the given prompt, downloads the result.
 * Returns the result image as a PNG buffer, or null if FAL_KEY is not set or the call fails.
 */
export async function generateStyledThumbnail(
  options: StyledThumbnailOptions
): Promise<Buffer | null> {
  const key = process.env.FAL_KEY?.trim();
  if (!key) return null;

  const promptText = options.style
    ? buildStyledPrompt(
        options.style,
        options.prompt,
        options.subline,
        options.preserveSubjects
      )
    : options.preserveSubjects
      ? PROMPT_PRESERVE_SUBJECTS_LEAD +
        (options.subline ? `${options.prompt} - ${options.subline}` : options.prompt)
      : options.subline
        ? `${options.prompt} - ${options.subline}`
        : options.prompt;
  const truncatedPrompt = promptText.slice(0, FAL_PROMPT_MAX_LENGTH);

  const usePreserve = options.preserveSubjects === true;

  try {
    const blobPart = new Uint8Array(options.imageBuffer);
    const file = new File([blobPart], "frame.png", { type: "image/png" });
    const imageUrl = await fal.storage.upload(file);

    const result = await fal.subscribe(FAL_MODEL, {
      input: {
        image_url: imageUrl,
        prompt: truncatedPrompt,
        ...(usePreserve && { lora_scale: FAL_LORA_SCALE_PRESERVE }),
      },
      logs: false,
    });

    const data = result.data as { images?: Array<{ url?: string }> };
    const url = data?.images?.[0]?.url;
    if (!url) return null;

    const res = await fetch(url);
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch {
    return null;
  }
}
