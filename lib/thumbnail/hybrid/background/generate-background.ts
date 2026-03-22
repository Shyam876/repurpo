import { fal } from "@fal-ai/client";
import sharp from "sharp";

import { getObjectBuffer, uploadBuffer } from "../../../storage";
import type { ThumbnailBriefHybrid, VariantSpec } from "../../contracts/ThumbnailBriefHybrid";
import { buildBackgroundPrompt, BACKGROUND_NEGATIVE_PROMPT } from "./build-background-prompt";
import { resolveBackgroundTemplateKey } from "./prompt-templates";
import { qaPersonInBackground } from "./qa-no-person";
import { variantBackgroundKey } from "../paths";
import { configureFal, hasFalKey } from "../fal-config";

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch bg ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function generateBackgroundForVariant(options: {
  briefId: string;
  brief: ThumbnailBriefHybrid;
  variantSpec: VariantSpec;
  templateKey: string;
  fluxSeed: number;
  onFallback: (code: string) => void;
}): Promise<{ storageKey: string }> {
  const { briefId, brief, variantSpec, templateKey, fluxSeed, onFallback } = options;
  const prompt = buildBackgroundPrompt({
    template_key: templateKey,
    archetype: variantSpec.archetype_override ?? brief.archetype,
    emotion_target: brief.emotion_target,
    topic_tags: brief.topic_tags ?? [],
    dominant_palette: brief.dominant_palette_snapshot ?? [],
    placement_hint: "leave clear negative space for a pasted subject",
  });

  const key = variantBackgroundKey(briefId, variantSpec.variant_type);
  const seed = fluxSeed;

  if (!hasFalKey()) {
    onFallback("background_generation");
    const solid = await sharp({
      create: {
        width: 1280,
        height: 720,
        channels: 3,
        background: { r: 24, g: 28, b: 36 },
      },
    })
      .jpeg({ quality: 95 })
      .toBuffer();
    await uploadBuffer({ key, body: solid, contentType: "image/jpeg" });
    return { storageKey: key };
  }

  configureFal();
  const model = process.env.FAL_FLUX_TXT2IMG_MODEL?.trim() || "fal-ai/flux/dev";
  const steps = Number(process.env.THUMBNAIL_BG_STEPS ?? "28") || 28;

  const result = await fal.subscribe(model, {
    input: {
      prompt,
      negative_prompt: BACKGROUND_NEGATIVE_PROMPT,
      image_size: { width: 1280, height: 720 },
      num_inference_steps: steps,
      guidance_scale: 7.5,
      num_images: 1,
      seed,
    },
    logs: false,
  });

  const data = result.data as { images?: Array<{ url?: string }> };
  const url = data?.images?.[0]?.url;
  if (!url) {
    onFallback("background_generation");
    const solid = await sharp({
      create: { width: 1280, height: 720, channels: 3, background: "#1a1a22" },
    })
      .jpeg({ quality: 95 })
      .toBuffer();
    await uploadBuffer({ key, body: solid, contentType: "image/jpeg" });
    return { storageKey: key };
  }

  let buf = await fetchBuffer(url);
  if (process.env.THUMBNAIL_VISION_QA_ENABLED === "true") {
    try {
      const hasPerson = await qaPersonInBackground(buf);
      if (hasPerson) {
        onFallback("background_qa_retry");
        const result2 = await fal.subscribe(model, {
          input: {
            prompt: `${prompt}, empty scene, absolutely no humans`,
            negative_prompt: `${BACKGROUND_NEGATIVE_PROMPT}, human, man, woman, child`,
            image_size: { width: 1280, height: 720 },
            num_inference_steps: steps,
            guidance_scale: 8.5,
            num_images: 1,
            seed: seed + 17,
          },
          logs: false,
        });
        const url2 = (result2.data as { images?: Array<{ url?: string }> })?.images?.[0]?.url;
        if (url2) buf = await fetchBuffer(url2);
      }
    } catch {
      onFallback("background_qa_blur");
    }
  }

  await uploadBuffer({ key, body: buf, contentType: "image/jpeg" });
  return { storageKey: key };
}

export async function blurBackgroundFromSourceFrame(options: {
  storagePath: string;
  briefId: string;
  variantType: string;
}): Promise<{ storageKey: string }> {
  const { buffer } = await getObjectBuffer({ key: options.storagePath });
  const blurred = await sharp(buffer).resize(1280, 720, { fit: "cover" }).blur(18).jpeg({ quality: 92 }).toBuffer();
  const key = variantBackgroundKey(options.briefId, options.variantType);
  await uploadBuffer({ key, body: blurred, contentType: "image/jpeg" });
  return { storageKey: key };
}

export function defaultTemplateKeyForVariant(
  brief: ThumbnailBriefHybrid,
  variantSpec: VariantSpec
): string {
  return resolveBackgroundTemplateKey({
    archetype: variantSpec.archetype_override ?? brief.archetype,
    emotion: brief.emotion_target,
    variantType: variantSpec.variant_type,
  });
}
