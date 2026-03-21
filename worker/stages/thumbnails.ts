/**
 * Thumbnails stage: extract key frames, generate 2–3 styled thumbnail concepts (Priority 3).
 * Uses one headline + prompt variation (close-up, wide shot) and different keyframes per concept.
 */
import { mkdtemp, rm, readFile, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { extractCandidateFrames, selectDiverseFrames, type CandidateFrame } from "../../lib/thumbnails/frames";
import { composePersonAndScreen } from "../../lib/thumbnails/compose";
import {
  generateComposedThumbnail,
  isGeminiComposeAvailable,
} from "../../lib/thumbnails/gemini-compose";
import { labelKeyframes, type LabeledFrame } from "../../lib/thumbnails/label-frames";
import { renderThumbnailImage } from "../../lib/thumbnails/render";
import { generateStyledThumbnail } from "../../lib/thumbnails/styled";
import { DEFAULT_THUMBNAIL_STYLE } from "../../lib/thumbnails/styles";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_THUMBNAILS,
  PLATFORM_JOB_LEVEL,
  type AnalysisChaptersPayload,
  type CopyPayload,
  type ThumbnailItem,
  type ThumbnailsPayload,
} from "../../lib/job-output-types";

type JobConfig = {
  outputTypes?: string[];
  platforms?: string[];
  thumbnailStyle?: string;
  thumbnailFrames?: Array<{ storageKey: string; role: string }>;
};

const THUMBNAILS_KEY_PREFIX = "jobs";
const THUMBNAIL_WIDTH = 1280;
const THUMBNAIL_HEIGHT = 720;
/** Max composed thumbnail concepts (F×G combinations capped). */
const MAX_COMPOSED_CONCEPTS = 10;
const NUM_CONCEPTS = 3;
const MAX_DIVERSE_KEYFRAMES = 15;
const FRAME_INTERVAL_SECONDS = 5;

/** Short prompt suffixes so the 3 concepts differ (close-up, wide, emphasis). */
const CONCEPT_PROMPT_SUFFIXES: string[] = [
  "",
  " Close-up, focus on subject.",
  " Wide shot, dynamic composition.",
];

/**
 * Run the thumbnails stage: extract frame, get headlines from copy, render N concepts, upload, upsert JobOutput.
 * Skips if job config does not request "thumbnails". Requires copy for at least one platform.
 */
export async function runThumbnailsStage(jobId: string): Promise<void> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }

  const config = job.config as JobConfig | null;
  const outputTypes = Array.isArray(config?.outputTypes) ? (config.outputTypes as string[]) : [];
  if (!outputTypes.includes("thumbnails")) {
    return;
  }

  if (process.env.THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE?.trim().toLowerCase() === "true") {
    console.log(
      `[${jobId}] Skipping legacy Gemini/compose thumbnails stage (THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true). ` +
        `Use Track B/C via ThumbnailGenerationJob.`
    );
    return;
  }

  const platforms = Array.isArray(config?.platforms) ? (config.platforms as string[]) : [];
  if (!platforms.length) {
    return;
  }

  // Load copy from first available platform for headline variants
  let copyPayload: CopyPayload | null = null;
  for (const platform of platforms) {
    const copyOutput = await prisma.jobOutput.findUnique({
      where: {
        jobId_outputType_platform: { jobId, outputType: OUTPUT_TYPE_COPY, platform },
      },
    });
    const payload = copyOutput?.payload as unknown as CopyPayload | null;
    if (payload && Array.isArray(payload.titles)) {
      copyPayload = payload;
      break;
    }
  }

  if (!copyPayload?.titles?.length) {
    throw new Error(
      `No copy found for job ${jobId}. Include "copy" in outputTypes when requesting thumbnails.`
    );
  }

  const project = job.project!;
  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    throw new Error(`Project ${project.id} has no sourceStorageKey. Upload a video first.`);
  }

  const primaryHeadline = copyPayload.titles[0];
  if (!primaryHeadline) {
    throw new Error(`Copy has no titles for job ${jobId}.`);
  }

  let chapters: Array<{ start: number; end: number }> | undefined;
  const chaptersOutput = await prisma.jobOutput.findUnique({
    where: {
      jobId_outputType_platform: {
        jobId,
        outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
        platform: PLATFORM_JOB_LEVEL,
      },
    },
  });
  const chaptersPayload = chaptersOutput?.payload as unknown as AnalysisChaptersPayload | null;
  if (chaptersPayload?.chapters?.length) {
    chapters = chaptersPayload.chapters.map((ch) => ({ start: ch.start, end: ch.end }));
  }

  const thumbnailStyle =
    (config?.thumbnailStyle as string | undefined) ?? DEFAULT_THUMBNAIL_STYLE;
  const useStyled = Boolean(process.env.FAL_KEY?.trim());

  // User-selected frames path: download from S3, compose by role, generate with preserve-subjects
  const userFrames = Array.isArray(config?.thumbnailFrames) ? config.thumbnailFrames : [];
  if (userFrames.length > 0) {
    let tempDir: string | null = null;
    try {
      tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-thumb-uf-"));
      const primaryBuffers: Buffer[] = [];
      const foregroundBuffers: Buffer[] = [];
      const backgroundBuffers: Buffer[] = [];

      for (let i = 0; i < userFrames.length; i++) {
        const f = userFrames[i]!;
        const dest = path.join(tempDir, `frame_${i}.png`);
        await downloadToFile({ key: f.storageKey, destinationPath: dest });
        const buf = await readFile(dest);
        if (f.role === "primary") primaryBuffers.push(buf);
        else if (f.role === "foreground") foregroundBuffers.push(buf);
        else backgroundBuffers.push(buf);
      }

      const singleBuffers = primaryBuffers.length
        ? primaryBuffers
        : foregroundBuffers.length
          ? foregroundBuffers
          : backgroundBuffers;
      const concepts: ThumbnailItem[] = [];

      // Build F×G combination pairs (foreground × background), capped at MAX_COMPOSED_CONCEPTS.
      const combinationPairs: { fgIdx: number; bgIdx: number }[] = [];
      if (foregroundBuffers.length > 0 && backgroundBuffers.length > 0) {
        for (let fgIdx = 0; fgIdx < foregroundBuffers.length; fgIdx++) {
          for (let bgIdx = 0; bgIdx < backgroundBuffers.length; bgIdx++) {
            if (combinationPairs.length >= MAX_COMPOSED_CONCEPTS) break;
            combinationPairs.push({ fgIdx, bgIdx });
          }
          if (combinationPairs.length >= MAX_COMPOSED_CONCEPTS) break;
        }
      }

      if (combinationPairs.length > 0) {
        // Generate one thumbnail per F×G pair (original-resolution buffers sent to Gemini).
        for (let i = 0; i < combinationPairs.length; i++) {
          const { fgIdx, bgIdx } = combinationPairs[i]!;
          const imageKey = `${THUMBNAILS_KEY_PREFIX}/${jobId}/outputs/thumbnails/${i}.png`;
          let buffer: Buffer | undefined;

          if (isGeminiComposeAvailable()) {
            buffer =
              (await generateComposedThumbnail({
                foregroundImages: [foregroundBuffers[fgIdx]!],
                backgroundImages: [backgroundBuffers[bgIdx]!],
                headline: primaryHeadline,
                style: thumbnailStyle,
              })) ?? undefined;
          }
          if (!buffer) {
            const composite = await composePersonAndScreen(
              foregroundBuffers[fgIdx]!,
              backgroundBuffers[bgIdx]!,
              { width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT }
            );
            const compPrompt = `Person in foreground, computer screen in background. ${primaryHeadline}`;
            buffer =
              (useStyled
                ? await generateStyledThumbnail({
                    imageBuffer: composite,
                    prompt: compPrompt,
                    style: thumbnailStyle,
                    preserveSubjects: true,
                  })
                : null) ?? composite;
          }
          await uploadBuffer({
            key: imageKey,
            body: buffer,
            contentType: "image/png",
          });
          concepts.push({
            imageStorageKey: imageKey,
            headline: primaryHeadline,
            variant: i === 0 ? "primary" : undefined,
          });
        }
      } else if (singleBuffers.length > 0) {
        // No fg+bg pairs: use single-frame concepts (primary, or fg-only, or bg-only), up to MAX_COMPOSED_CONCEPTS.
        const count = Math.min(MAX_COMPOSED_CONCEPTS, singleBuffers.length);
        for (let i = 0; i < count; i++) {
          const promptSuffix = CONCEPT_PROMPT_SUFFIXES[i % CONCEPT_PROMPT_SUFFIXES.length] ?? "";
          const headline = primaryHeadline + promptSuffix;
          const imageKey = `${THUMBNAILS_KEY_PREFIX}/${jobId}/outputs/thumbnails/${i}.png`;
          const single = singleBuffers[i % singleBuffers.length]!;
          const buffer =
            (useStyled
              ? await generateStyledThumbnail({
                  imageBuffer: single,
                  prompt: headline,
                  style: thumbnailStyle,
                  preserveSubjects: true,
                })
              : null) ?? single;
          await uploadBuffer({
            key: imageKey,
            body: buffer,
            contentType: "image/png",
          });
          concepts.push({
            imageStorageKey: imageKey,
            headline: primaryHeadline,
            variant: i === 0 ? "primary" : undefined,
          });
        }
      }

      const payload: ThumbnailsPayload = { concepts };
      await prisma.jobOutput.upsert({
        where: {
          jobId_outputType_platform: {
            jobId,
            outputType: OUTPUT_TYPE_THUMBNAILS,
            platform: PLATFORM_JOB_LEVEL,
          },
        },
        create: {
          jobId,
          outputType: OUTPUT_TYPE_THUMBNAILS,
          platform: PLATFORM_JOB_LEVEL,
          payload: payload as object,
        },
        update: {
          payload: payload as object,
          updatedAt: new Date(),
        },
      });
    } finally {
      if (tempDir) {
        try {
          await rm(tempDir, { recursive: true, force: true });
        } catch (e) {
          console.warn("Thumbnails stage: failed to remove temp dir (user frames)", tempDir, e);
        }
      }
    }
    return;
  }

  let tempDir: string | null = null;

  try {
    const videoPath = await getProjectVideoPath(project.id, storageKey);
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-thumb-"));

    const durationSeconds = project.durationSeconds ?? 0;

    let keyframes: LabeledFrame[];
    try {
      const candidates = await extractCandidateFrames(videoPath, durationSeconds, {
        intervalSeconds: FRAME_INTERVAL_SECONDS,
        chapters,
        framesPerChapter: 2,
        useSceneDetection: true,
        outputDir: tempDir,
      });
      const diverse = await selectDiverseFrames(candidates, MAX_DIVERSE_KEYFRAMES);
      keyframes = await labelKeyframes(diverse);
    } catch (e) {
      console.warn("Thumbnails stage: diverse frame extraction failed, using single frame", e);
      const fallbackPath = path.join(tempDir, "frame.png");
      const timeSeconds = durationSeconds > 0 ? durationSeconds * 0.1 : 0;
      await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: fallbackPath });
      keyframes = await labelKeyframes([{ timeSeconds, path: fallbackPath }]);
    }

    if (!keyframes.length) {
      const fallbackPath = path.join(tempDir, "frame.png");
      await extractFrame({ sourcePath: videoPath, timeSeconds: 0, outputPath: fallbackPath });
      keyframes = await labelKeyframes([{ timeSeconds: 0, path: fallbackPath }]);
    }

    // Priority 5: pick person + screen for composition; up to 2 concepts when we have multiple pairs
    const personFrames = keyframes.filter((f) => f.label === "person");
    const screenFrames = keyframes.filter((f) => f.label === "screen");
    const useGeminiCompose = isGeminiComposeAvailable();
    const canCompose =
      (useGeminiCompose || useStyled) &&
      personFrames.length > 0 &&
      screenFrames.length > 0;

    /** For concept i, return person/screen indices to use for composition, or null for single-frame. */
    const getCompositionPair = (i: number): { personIndex: number; screenIndex: number } | null => {
      if (!canCompose) return null;
      if (i === 0) return { personIndex: 0, screenIndex: 0 };
      if (i === 1) {
        if (personFrames.length >= 2 && screenFrames.length >= 2) return { personIndex: 1, screenIndex: 1 };
        if (personFrames.length >= 2) return { personIndex: 1, screenIndex: 0 };
        if (screenFrames.length >= 2) return { personIndex: 0, screenIndex: 1 };
      }
      return null;
    };

    const concepts: ThumbnailItem[] = [];

    for (let i = 0; i < NUM_CONCEPTS; i++) {
      const promptSuffix = CONCEPT_PROMPT_SUFFIXES[i] ?? "";
      const headline = primaryHeadline + promptSuffix;

      const imageKey = `${THUMBNAILS_KEY_PREFIX}/${jobId}/outputs/thumbnails/${i}.png`;
      let buffer: Buffer | undefined;

      const pair = getCompositionPair(i);
      let usedComposed = false;

      if (pair !== null) {
        try {
          const personFrame = personFrames[pair.personIndex]!;
          const screenFrame = screenFrames[pair.screenIndex]!;
          const personBuffer = await readFile(personFrame.path);
          const screenBuffer = await readFile(screenFrame.path);

          if (useGeminiCompose) {
            const geminiBuffer = await generateComposedThumbnail({
              foregroundImages: [personBuffer],
              backgroundImages: [screenBuffer],
              headline: primaryHeadline,
              style: thumbnailStyle,
            });
            if (geminiBuffer) {
              buffer = geminiBuffer;
              usedComposed = true;
            }
          }
          if (!usedComposed) {
            const compositeBuffer = await composePersonAndScreen(personBuffer, screenBuffer, {
              width: THUMBNAIL_WIDTH,
              height: THUMBNAIL_HEIGHT,
            });
            const compositionPrompt = `Person in foreground, computer screen in background. ${primaryHeadline}`;
            const styledBuffer =
              useStyled
                ? await generateStyledThumbnail({
                    imageBuffer: compositeBuffer,
                    prompt: compositionPrompt,
                    style: thumbnailStyle,
                    preserveSubjects: true,
                  })
                : null;
            buffer = styledBuffer ?? compositeBuffer;
            usedComposed = true;
          }
        } catch (e) {
          console.warn(`Thumbnails stage: composition failed for concept ${i}, using single frame`, e);
        }
      }

      if (pair === null || !usedComposed) {
        const keyframe = keyframes[i % keyframes.length]!;
        const framePath = keyframe.path;
        const frameBuffer = await readFile(framePath);

        if (useStyled) {
          const styledBuffer = await generateStyledThumbnail({
            imageBuffer: frameBuffer,
            prompt: headline,
            style: thumbnailStyle,
            preserveSubjects: true,
          });
          if (styledBuffer) {
            buffer = styledBuffer;
          } else {
            const outPath = path.join(tempDir, `thumb-${i}.png`);
            await renderThumbnailImage({
              sourceImagePath: framePath,
              headline,
              outputPath: outPath,
              width: THUMBNAIL_WIDTH,
              height: THUMBNAIL_HEIGHT,
            });
            buffer = await readFile(outPath);
            try {
              await unlink(outPath);
            } catch {
              // ignore
            }
          }
        } else {
          const outPath = path.join(tempDir, `thumb-${i}.png`);
          await renderThumbnailImage({
            sourceImagePath: framePath,
            headline,
            outputPath: outPath,
            width: THUMBNAIL_WIDTH,
            height: THUMBNAIL_HEIGHT,
          });
          buffer = await readFile(outPath);
          try {
            await unlink(outPath);
          } catch {
            // ignore
          }
        }
      }

      if (!buffer) {
        throw new Error(`Thumbnails stage: failed to produce image for concept ${i}`);
      }

      await uploadBuffer({
        key: imageKey,
        body: buffer,
        contentType: "image/png",
      });

      concepts.push({
        imageStorageKey: imageKey,
        headline: primaryHeadline,
        variant: i === 0 ? "primary" : undefined,
      });
    }

    const payload: ThumbnailsPayload = { concepts };

    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_THUMBNAILS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId,
        outputType: OUTPUT_TYPE_THUMBNAILS,
        platform: PLATFORM_JOB_LEVEL,
        payload: payload as object,
      },
      update: {
        payload: payload as object,
        updatedAt: new Date(),
      },
    });
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Thumbnails stage: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
