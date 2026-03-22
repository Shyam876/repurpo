import { fal } from "@fal-ai/client";
import sharp from "sharp";

import type { ThumbnailBriefHybrid } from "../../contracts/ThumbnailBriefHybrid";
import { configureFal, hasFalKey } from "../fal-config";
import { tempMaskedForCoherenceKey } from "../paths";
import { uploadBuffer } from "../../../storage";

export function buildCoherencePrompt(brief: ThumbnailBriefHybrid): string {
  return `Subtle color grading and lighting harmony for background regions only; masked black areas must remain unchanged; cinematic; ${brief.emotion_target} mood; no people, no text`;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`coherence fetch ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function runFluxImg2ImgCoherence(options: {
  maskedBuffer: Buffer;
  fluxSeed: number;
  brief: ThumbnailBriefHybrid;
  thumbnailJobId: string;
  variantType: string;
}): Promise<Buffer> {
  if (!hasFalKey()) {
    return sharp(options.maskedBuffer).png().toBuffer();
  }
  configureFal();
  const model = process.env.FAL_FLUX_IMG2IMG_MODEL?.trim() || "fal-ai/flux/dev/image-to-image";
  const strength = Number(process.env.THUMBNAIL_COHERENCE_STRENGTH ?? "0.25") || 0.25;

  const file = new File([new Uint8Array(options.maskedBuffer)], "masked.jpg", { type: "image/jpeg" });
  const imageUrl = await fal.storage.upload(file);

  const result = await fal.subscribe(model, {
    input: {
      image_url: imageUrl,
      prompt: buildCoherencePrompt(options.brief),
      negative_prompt: "text, watermark, logo, people, faces, person",
      strength,
      num_inference_steps: 20,
      guidance_scale: 5,
      seed: options.fluxSeed + 1000,
    },
    logs: false,
  });

  const data = result.data as { images?: Array<{ url?: string }> };
  const url = data?.images?.[0]?.url;
  if (!url) return sharp(options.maskedBuffer).png().toBuffer();
  const buf = await fetchBuffer(url);
  const key = tempMaskedForCoherenceKey(options.thumbnailJobId, options.variantType);
  await uploadBuffer({ key, body: buf, contentType: "image/png" }).catch(() => undefined);
  return buf;
}
