/**
 * Rough script: load images from a local folder, label them with vision,
 * group into simple buckets, select templates, and generate composed thumbnails
 * with Gemini into an output folder.
 *
 * Usage (example):
 *   npx ts-node --project tsconfig.worker.json -r dotenv/config worker/rough-thumbnails.ts \
 *     --inputDir ./rough-input \
 *     --outputDir ./rough-output \
 *     --headline "How to grow on YouTube" \
 *     --style professional
 */

import { mkdir, readFile, readdir, stat, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, createPartFromBase64, createPartFromText, createUserContent, Modality } from "@google/genai";
import { getStylePromptPrefix } from "../lib/thumbnails/styles";
import { labelKeyframes, type LabeledFrame } from "../lib/thumbnails/label-frames";

// --- Types for buckets and templates ---

type ThumbnailBucketId = "FACE" | "SCREEN" | "OTHER" | "FACE_SCREEN";

type ThumbnailTemplateId =
  | "face_plus_screen_compose"
  | "face_focus"
  | "screen_focus"
  | "generic_safe";

interface ThumbnailTemplate {
  id: ThumbnailTemplateId;
  label: string;
  supportedBuckets: ThumbnailBucketId[];
  buildPrompt: (opts: {
    headline: string;
    style?: string;
    bucket: ThumbnailBucketId;
  }) => string;
}

// Simple template catalog for rough experimentation
const TEMPLATES: ThumbnailTemplate[] = [
  {
    id: "face_plus_screen_compose",
    label: "Face + screen composition",
    supportedBuckets: ["FACE_SCREEN"],
    buildPrompt: ({ headline, style }) => {
      const stylePrefix = style ? getStylePromptPrefix(style) : "";
      return [
        stylePrefix,
        "Create a single 16:9 YouTube thumbnail that combines the two images I provided.",
        "Use the first image as the foreground person/main subject and the second image as the background computer screen or scene.",
        "Preserve the face exactly as in the foreground image. Blend the subject into the background naturally.",
        "Leave a large clean area for a bold, readable title.",
        `Use this title as the main caption: "${headline.trim()}".`,
      ]
        .filter(Boolean)
        .join(" ");
    },
  },
  {
    id: "face_focus",
    label: "Single face focus",
    supportedBuckets: ["FACE", "OTHER"],
    buildPrompt: ({ headline, style }) => {
      const stylePrefix = style ? getStylePromptPrefix(style) : "";
      return [
        stylePrefix,
        "Create a 16:9 thumbnail that emphasizes a single expressive face in the foreground.",
        "Preserve the face exactly as in the image. Clean up the background and add subtle depth-of-field.",
        "Leave clear space on one side for the title text.",
        `Use this title as the main caption: "${headline.trim()}".`,
      ]
        .filter(Boolean)
        .join(" ");
    },
  },
  {
    id: "screen_focus",
    label: "Screen / product focus",
    supportedBuckets: ["SCREEN", "OTHER"],
    buildPrompt: ({ headline, style }) => {
      const stylePrefix = style ? getStylePromptPrefix(style) : "";
      return [
        stylePrefix,
        "Create a 16:9 thumbnail that focuses on the screen or product in the image.",
        "Make the interface or content crisp and readable, with a subtle glow.",
        "Leave a clean region for title text that does not overlap important UI.",
        `Use this title as the main caption: "${headline.trim()}".`,
      ]
        .filter(Boolean)
        .join(" ");
    },
  },
  {
    id: "generic_safe",
    label: "Generic safe thumbnail",
    supportedBuckets: ["FACE", "SCREEN", "OTHER"],
    buildPrompt: ({ headline, style }) => {
      const stylePrefix = style ? getStylePromptPrefix(style) : "";
      return [
        stylePrefix,
        "Create a clean, click-worthy 16:9 thumbnail based on this image.",
        "Preserve key subjects but simplify the background and improve lighting.",
        "Leave obvious room for a big, bold headline.",
        `Use this title as the main caption: "${headline.trim()}".`,
      ]
        .filter(Boolean)
        .join(" ");
    },
  },
];

// --- CLI args ---

interface RoughArgs {
  inputDir: string;
  outputDir: string;
  headline: string;
  style?: string;
}

function parseArgs(argv: string[]): RoughArgs {
  const args: Record<string, string> = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const value = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
      args[key] = value;
    }
  }

  const inputDir = args.inputDir || args["input-dir"];
  const outputDir = args.outputDir || args["output-dir"] || "./rough-output";
  const headline = args.headline || "Default headline for rough thumbnails";
  const style = args.style;

  if (!inputDir) {
    throw new Error(
      "Missing --inputDir. Example:\n" +
        "  npx ts-node --project tsconfig.worker.json -r dotenv/config worker/rough-thumbnails.ts " +
        "--inputDir ./rough-input --outputDir ./rough-output --headline \"My video title\" --style professional"
    );
  }

  return { inputDir, outputDir, headline, style };
}

// --- Helpers: load images, label, bucket, templates ---

interface SimpleCandidateFrame {
  timeSeconds: number;
  path: string;
}

async function loadImageFramesFromDir(inputDir: string): Promise<SimpleCandidateFrame[]> {
  const entries = await readdir(inputDir);
  const frames: SimpleCandidateFrame[] = [];
  let index = 0;

  for (const name of entries) {
    const fullPath = path.join(inputDir, name);
    const st = await stat(fullPath);
    if (!st.isFile()) continue;
    const lower = name.toLowerCase();
    if (!lower.endsWith(".png") && !lower.endsWith(".jpg") && !lower.endsWith(".jpeg") && !lower.endsWith(".webp")) {
      continue;
    }
    frames.push({ timeSeconds: index, path: fullPath });
    index += 1;
  }

  if (!frames.length) {
    throw new Error(`No image files found in ${inputDir}`);
  }

  console.log(`Loaded ${frames.length} image(s) from ${inputDir}`);
  return frames;
}

interface BucketedFrames {
  face: LabeledFrame[];
  screen: LabeledFrame[];
  other: LabeledFrame[];
}

function bucketFrames(frames: LabeledFrame[]): BucketedFrames {
  const face: LabeledFrame[] = [];
  const screen: LabeledFrame[] = [];
  const other: LabeledFrame[] = [];

  for (const f of frames) {
    if (f.label === "person") face.push(f);
    else if (f.label === "screen") screen.push(f);
    else other.push(f);
  }

  console.log(
    `Bucketed frames: face=${face.length}, screen=${screen.length}, other=${other.length}`
  );
  return { face, screen, other };
}

interface ConceptPlan {
  index: number;
  bucket: ThumbnailBucketId;
  template: ThumbnailTemplate;
  /** For composed concepts (FACE_SCREEN): indices into face/screen arrays. */
  personIndex?: number;
  screenIndex?: number;
  /** For single-image concepts: which array to read from and which index. */
  sourceType?: "face" | "screen" | "other";
  sourceIndex?: number;
}

function selectTemplatesForBuckets(bucket: ThumbnailBucketId): ThumbnailTemplate[] {
  return TEMPLATES.filter((t) => t.supportedBuckets.includes(bucket));
}

function planConcepts(buckets: BucketedFrames, numConcepts: number): ConceptPlan[] {
  const plans: ConceptPlan[] = [];
  let conceptIndex = 0;

  const hasFace = buckets.face.length > 0;
  const hasScreen = buckets.screen.length > 0;

  // Concept 0: prefer FACE_SCREEN composition if we have both
  if (conceptIndex < numConcepts && hasFace && hasScreen) {
    const templates = selectTemplatesForBuckets("FACE_SCREEN");
    if (templates.length > 0) {
      plans.push({
        index: conceptIndex++,
        bucket: "FACE_SCREEN",
        template: templates[0]!,
        personIndex: 0,
        screenIndex: 0,
      });
    }
  }

  // Concept 1: another FACE_SCREEN pair if we have more frames
  if (conceptIndex < numConcepts && hasFace && hasScreen && (buckets.face.length > 1 || buckets.screen.length > 1)) {
    const templates = selectTemplatesForBuckets("FACE_SCREEN");
    if (templates.length > 0) {
      const personIndex = buckets.face.length > 1 ? 1 : 0;
      const screenIndex = buckets.screen.length > 1 ? 1 : 0;
      plans.push({
        index: conceptIndex++,
        bucket: "FACE_SCREEN",
        template: templates[0]!,
        personIndex,
        screenIndex,
      });
    }
  }

  // Remaining concepts: single-image templates, prefer FACE, then SCREEN, then OTHER
  const singleBuckets: Array<{ bucket: ThumbnailBucketId; type: "face" | "screen" | "other" }> = [
    { bucket: "FACE", type: "face" },
    { bucket: "SCREEN", type: "screen" },
    { bucket: "OTHER", type: "other" },
  ];

  const counters: Record<"face" | "screen" | "other", number> = {
    face: 0,
    screen: 0,
    other: 0,
  };

  while (conceptIndex < numConcepts) {
    let planned = false;
    for (const { bucket, type } of singleBuckets) {
      if (conceptIndex >= numConcepts) break;
      const arr = buckets[type];
      const idx = counters[type];
      if (idx >= arr.length) continue;
      const templates = selectTemplatesForBuckets(bucket);
      if (!templates.length) continue;
      plans.push({
        index: conceptIndex++,
        bucket,
        template: templates[0]!,
        sourceType: type,
        sourceIndex: idx,
      });
      counters[type] = idx + 1;
      planned = true;
    }
    if (!planned) break;
  }

  return plans;
}

// --- Gemini helper ---

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-image";
const COMPOSE_ASPECT_RATIO = "16:9";
const COMPOSE_IMAGE_SIZE = "2K";

async function generateGeminiThumbnail(
  buffers: Buffer[],
  prompt: string
): Promise<Buffer | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.warn("GEMINI_API_KEY not set; cannot generate thumbnails.");
    return null;
  }

  const model = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  const parts = [createPartFromText(prompt)];
  for (const buf of buffers) {
    parts.push(createPartFromBase64(buf.toString("base64"), "image/png"));
  }
  const contents = createUserContent(parts);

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
}

// --- Main ---

async function main() {
  const args = parseArgs(process.argv);
  const { inputDir, outputDir, headline, style } = args;

  console.log("Rough thumbnails script starting with:");
  console.log({ inputDir, outputDir, headline, style });

  await mkdir(outputDir, { recursive: true });

  // 1) Load images from local folder
  const simpleFrames = await loadImageFramesFromDir(inputDir);

  // 2) Label frames via existing vision helper
  const labeled = await labelKeyframes(simpleFrames, { skipVision: false });

  // 3) Bucket frames
  const buckets = bucketFrames(labeled);

  // 4) Plan concepts (up to 3 for now)
  const NUM_CONCEPTS = 3;
  const plans = planConcepts(buckets, NUM_CONCEPTS);
  console.log("Planned concepts:", plans.map((p) => ({
    index: p.index,
    bucket: p.bucket,
    templateId: p.template.id,
  })));

  if (!plans.length) {
    console.warn("No concepts planned; nothing to generate.");
    return;
  }

  // 5) Generate thumbnails per plan
  for (const plan of plans) {
    const outPath = path.join(outputDir, `concept_${plan.index}.png`);
    let buffers: Buffer[] = [];

    if (plan.bucket === "FACE_SCREEN" && plan.personIndex != null && plan.screenIndex != null) {
      const personFrame = buckets.face[plan.personIndex];
      const screenFrame = buckets.screen[plan.screenIndex];
      const personBuf = await readFile(personFrame.path);
      const screenBuf = await readFile(screenFrame.path);
      buffers = [personBuf, screenBuf];
    } else if (plan.sourceType && plan.sourceIndex != null) {
      const arr = buckets[plan.sourceType];
      const frame = arr[plan.sourceIndex];
      const buf = await readFile(frame.path);
      buffers = [buf];
    } else {
      console.warn(`Plan ${plan.index} has no source images; skipping.`);
      continue;
    }

    const prompt = plan.template.buildPrompt({
      headline,
      style,
      bucket: plan.bucket,
    });

    console.log(`Generating concept ${plan.index} with template ${plan.template.id}`);
    const result = await generateGeminiThumbnail(buffers, prompt);
    if (!result) {
      console.warn(`Failed to generate concept ${plan.index}`);
      continue;
    }

    await writeFile(outPath, result);
    console.log(`Wrote concept ${plan.index} to ${outPath}`);
  }

  console.log("Rough thumbnails script finished.");
}

// Run if executed directly
if (require.main === module) {
  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

