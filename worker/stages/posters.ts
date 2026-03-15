/**
 * Posters stage: one poster per platform (headline + CTA from copy), render at platform size, upload.
 * Day 8 Task 6 — see docs/day8_tasks.md.
 */
import { mkdtemp, rm, readFile, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import sharp from "sharp";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { extractCandidateFrames, selectDiverseFrames, type CandidateFrame } from "../../lib/thumbnails/frames";
import { renderPosterImage } from "../../lib/thumbnails/render";
import { generateStyledThumbnail } from "../../lib/thumbnails/styled";
import { DEFAULT_THUMBNAIL_STYLE } from "../../lib/thumbnails/styles";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_POSTERS,
  PLATFORM_JOB_LEVEL,
  type AnalysisChaptersPayload,
  type CopyPayload,
  type PosterItem,
  type PostersPayload,
} from "../../lib/job-output-types";

const MAX_DIVERSE_KEYFRAMES = 15;
const FRAME_INTERVAL_SECONDS = 5;

type JobConfig = {
  outputTypes?: string[];
  platforms?: string[];
  thumbnailStyle?: string;
  thumbnailFrames?: Array<{ storageKey: string; role: string }>;
};

const POSTERS_KEY_PREFIX = "jobs";

/** Platform-specific poster dimensions (width x height). */
const POSTER_SIZE: Record<string, { width: number; height: number }> = {
  youtube: { width: 1280, height: 720 },
  instagram_reels: { width: 1080, height: 1920 },
  tiktok: { width: 1080, height: 1920 },
  linkedin: { width: 1080, height: 1080 },
  facebook: { width: 1200, height: 630 },
  instagram: { width: 1080, height: 1080 },
};

const DEFAULT_POSTER_SIZE = { width: 1080, height: 1080 };

function getPosterSize(platform: string): { width: number; height: number } {
  return POSTER_SIZE[platform] ?? DEFAULT_POSTER_SIZE;
}

const DEFAULT_CTA: Record<string, string> = {
  youtube: "Watch now",
  instagram_reels: "Link in bio",
  tiktok: "Watch full video",
  linkedin: "Watch now",
  facebook: "Watch now",
  instagram: "Link in bio",
};

function getCta(platform: string): string {
  return DEFAULT_CTA[platform] ?? "Watch now";
}

/**
 * Run the posters stage: extract frame, for each platform render poster (headline + CTA from copy), upload, upsert JobOutput.
 * Skips if job config does not request "posters". Requires copy per platform.
 */
export async function runPostersStage(jobId: string): Promise<void> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }

  const config = job.config as JobConfig | null;
  const outputTypes = Array.isArray(config?.outputTypes) ? (config.outputTypes as string[]) : [];
  if (!outputTypes.includes("posters")) {
    return;
  }

  const platforms = Array.isArray(config?.platforms) ? (config.platforms as string[]) : [];
  if (!platforms.length) {
    return;
  }

  const project = job.project!;
  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    throw new Error(`Project ${project.id} has no sourceStorageKey. Upload a video first.`);
  }

  // Load copy per platform for headline (and ensure we have at least one)
  const copyByPlatform: Record<string, CopyPayload> = {};
  for (const platform of platforms) {
    const copyOutput = await prisma.jobOutput.findUnique({
      where: {
        jobId_outputType_platform: { jobId, outputType: OUTPUT_TYPE_COPY, platform },
      },
    });
    const payload = copyOutput?.payload as unknown as CopyPayload | null;
    if (payload && Array.isArray(payload.titles)) {
      copyByPlatform[platform] = payload;
    }
  }

  if (Object.keys(copyByPlatform).length === 0) {
    throw new Error(
      `No copy found for job ${jobId}. Include "copy" in outputTypes when requesting posters.`
    );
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

  const userFrames = Array.isArray(config?.thumbnailFrames) ? config.thumbnailFrames : [];
  const thumbnailStyle =
    (config?.thumbnailStyle as string | undefined) ?? DEFAULT_THUMBNAIL_STYLE;
  const useStyled = Boolean(process.env.FAL_KEY?.trim());

  let tempDir: string | null = null;

  try {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-posters-"));

    // User-selected frames: use first primary/foreground/background as poster image for all platforms
    if (userFrames.length > 0) {
      const first =
        userFrames.find((f) => f.role === "primary") ??
        userFrames.find((f) => f.role === "foreground") ??
        userFrames[0];
      if (first) {
        const dest = path.join(tempDir, "user-frame.png");
        await downloadToFile({ key: first.storageKey, destinationPath: dest });
        const frameBuffer = await readFile(dest);
        const posterItems: PosterItem[] = [];

        for (const platform of platforms) {
          const copy = copyByPlatform[platform];
          if (!copy?.titles?.length) continue;
          const headline = copy.titles[0]!;
          const cta = getCta(platform);
          const { width, height } = getPosterSize(platform);
          const outPath = path.join(tempDir, `poster-${platform}.png`);
          let buffer: Buffer;

          if (useStyled) {
            const styledBuffer = await generateStyledThumbnail({
              imageBuffer: frameBuffer,
              prompt: headline,
              subline: cta,
              style: thumbnailStyle,
              preserveSubjects: true,
            });
            if (styledBuffer) {
              buffer = await sharp(styledBuffer)
                .resize(width, height, { fit: "cover", position: "center" })
                .png()
                .toBuffer();
            } else {
              await renderPosterImage({
                sourceImagePath: dest,
                headline,
                cta,
                outputPath: outPath,
                width,
                height,
              });
              buffer = await readFile(outPath);
            }
          } else {
            await renderPosterImage({
              sourceImagePath: dest,
              headline,
              cta,
              outputPath: outPath,
              width,
              height,
            });
            buffer = await readFile(outPath);
          }

          const imageKey = `${POSTERS_KEY_PREFIX}/${jobId}/outputs/posters/${platform}.png`;
          await uploadBuffer({
            key: imageKey,
            body: buffer,
            contentType: "image/png",
          });
          posterItems.push({
            imageStorageKey: imageKey,
            platform,
            headline,
            cta,
          });
        }

        const payload: PostersPayload = { posters: posterItems };
        await prisma.jobOutput.upsert({
          where: {
            jobId_outputType_platform: {
              jobId,
              outputType: OUTPUT_TYPE_POSTERS,
              platform: PLATFORM_JOB_LEVEL,
            },
          },
          create: {
            jobId,
            outputType: OUTPUT_TYPE_POSTERS,
            platform: PLATFORM_JOB_LEVEL,
            payload: payload as object,
          },
          update: {
            payload: payload as object,
            updatedAt: new Date(),
          },
        });
      }
      return;
    }

    const videoPath = await getProjectVideoPath(project.id, storageKey);

    const durationSeconds = project.durationSeconds ?? 0;

    let keyframes: CandidateFrame[];
    try {
      const candidates = await extractCandidateFrames(videoPath, durationSeconds, {
        intervalSeconds: FRAME_INTERVAL_SECONDS,
        chapters,
        framesPerChapter: 2,
        useSceneDetection: true,
        outputDir: tempDir,
      });
      keyframes = await selectDiverseFrames(candidates, MAX_DIVERSE_KEYFRAMES);
    } catch (e) {
      console.warn("Posters stage: diverse frame extraction failed, using single frame", e);
      const fallbackPath = path.join(tempDir, "frame.png");
      const timeSeconds = durationSeconds > 0 ? durationSeconds * 0.1 : 0;
      await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: fallbackPath });
      keyframes = [{ timeSeconds, path: fallbackPath }];
    }

    if (!keyframes.length) {
      const fallbackPath = path.join(tempDir, "frame.png");
      await extractFrame({ sourcePath: videoPath, timeSeconds: 0, outputPath: fallbackPath });
      keyframes = [{ timeSeconds: 0, path: fallbackPath }];
    }

    const posterItems: PosterItem[] = [];
    let platformIndex = 0;

    for (const platform of platforms) {
      const copy = copyByPlatform[platform];
      if (!copy?.titles?.length) continue;

      const keyframe = keyframes[platformIndex % keyframes.length]!;
      const framePath = keyframe.path;
      const frameBuffer = await readFile(framePath);
      platformIndex++;

      const headline = copy.titles[0]!;
      const cta = getCta(platform);
      const { width, height } = getPosterSize(platform);
      const outPath = path.join(tempDir, `poster-${platform}.png`);
      let buffer: Buffer;

      if (useStyled) {
        const styledBuffer = await generateStyledThumbnail({
          imageBuffer: frameBuffer,
          prompt: headline,
          subline: cta,
          style: thumbnailStyle,
          preserveSubjects: true,
        });
        if (styledBuffer) {
          buffer = await sharp(styledBuffer)
            .resize(width, height, { fit: "cover", position: "center" })
            .png()
            .toBuffer();
        } else {
          await renderPosterImage({
            sourceImagePath: framePath,
            headline,
            cta,
            outputPath: outPath,
            width,
            height,
          });
          buffer = await readFile(outPath);
          try {
            await unlink(outPath);
          } catch {
            // ignore
          }
        }
      } else {
        await renderPosterImage({
          sourceImagePath: framePath,
          headline,
          cta,
          outputPath: outPath,
          width,
          height,
        });
        buffer = await readFile(outPath);
        try {
          await unlink(outPath);
        } catch {
          // ignore
        }
      }

      const imageKey = `${POSTERS_KEY_PREFIX}/${jobId}/outputs/posters/${platform}.png`;
      await uploadBuffer({
        key: imageKey,
        body: buffer,
        contentType: "image/png",
      });

      posterItems.push({
        imageStorageKey: imageKey,
        platform,
        headline,
        cta,
      });
    }

    const payload: PostersPayload = { posters: posterItems };

    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_POSTERS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId,
        outputType: OUTPUT_TYPE_POSTERS,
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
        console.warn("Posters stage: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
