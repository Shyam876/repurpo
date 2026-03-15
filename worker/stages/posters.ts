/**
 * Posters stage: one poster per platform (headline + CTA from copy), render at platform size, upload.
 * Day 8 Task 6 — see docs/day8_tasks.md.
 */
import { mkdtemp, rm, readFile, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { renderPosterImage } from "../../lib/thumbnails/render";
import {
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_POSTERS,
  PLATFORM_JOB_LEVEL,
  type CopyPayload,
  type PosterItem,
  type PostersPayload,
} from "../../lib/job-output-types";

type JobConfig = { outputTypes?: string[]; platforms?: string[] };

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

  let tempDir: string | null = null;

  try {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-posters-"));
    const videoPath = path.join(tempDir, path.basename(storageKey) || "source");
    await downloadToFile({ key: storageKey, destinationPath: videoPath });

    const durationSeconds = project.durationSeconds ?? 0;
    const timeSeconds = durationSeconds > 0 ? durationSeconds * 0.1 : 0;
    const framePath = path.join(tempDir, "frame.png");
    await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: framePath });

    const posterItems: PosterItem[] = [];

    for (const platform of platforms) {
      const copy = copyByPlatform[platform];
      if (!copy?.titles?.length) continue;

      const headline = copy.titles[0]!;
      const cta = getCta(platform);
      const { width, height } = getPosterSize(platform);
      const outPath = path.join(tempDir, `poster-${platform}.png`);

      await renderPosterImage({
        sourceImagePath: framePath,
        headline,
        cta,
        outputPath: outPath,
        width,
        height,
      });

      const imageKey = `${POSTERS_KEY_PREFIX}/${jobId}/outputs/posters/${platform}.png`;
      const buffer = await readFile(outPath);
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

      try {
        await unlink(outPath);
      } catch {
        // ignore
      }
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
