/**
 * Thumbnails stage: extract key frame, overlay headline variants from copy, upload N concepts.
 * Day 8 Task 5 — see docs/day8_tasks.md.
 */
import { mkdtemp, rm, readFile, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { renderThumbnailImage } from "../../lib/thumbnails/render";
import {
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_THUMBNAILS,
  PLATFORM_JOB_LEVEL,
  type CopyPayload,
  type ThumbnailItem,
  type ThumbnailsPayload,
} from "../../lib/job-output-types";

type JobConfig = { outputTypes?: string[]; platforms?: string[] };

const THUMBNAILS_KEY_PREFIX = "jobs";
const THUMBNAIL_WIDTH = 1280;
const THUMBNAIL_HEIGHT = 720;
const NUM_CONCEPTS = 5;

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

  const headlines = copyPayload.titles.slice(0, NUM_CONCEPTS);
  if (!headlines.length) {
    throw new Error(`Copy has no titles for job ${jobId}.`);
  }

  let tempDir: string | null = null;

  try {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-thumb-"));
    const videoPath = path.join(tempDir, path.basename(storageKey) || "source");
    await downloadToFile({ key: storageKey, destinationPath: videoPath });

    const durationSeconds = project.durationSeconds ?? 0;
    const timeSeconds = durationSeconds > 0 ? durationSeconds * 0.1 : 0;
    const framePath = path.join(tempDir, "frame.png");
    await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: framePath });

    const concepts: ThumbnailItem[] = [];

    for (let i = 0; i < headlines.length; i++) {
      const headline = headlines[i]!;
      const outPath = path.join(tempDir, `thumb-${i}.png`);

      await renderThumbnailImage({
        sourceImagePath: framePath,
        headline,
        outputPath: outPath,
        width: THUMBNAIL_WIDTH,
        height: THUMBNAIL_HEIGHT,
      });

      const imageKey = `${THUMBNAILS_KEY_PREFIX}/${jobId}/outputs/thumbnails/${i}.png`;
      const buffer = await readFile(outPath);
      await uploadBuffer({
        key: imageKey,
        body: buffer,
        contentType: "image/png",
      });

      concepts.push({
        imageStorageKey: imageKey,
        headline,
        variant: i === 0 ? "primary" : undefined,
      });

      try {
        await unlink(outPath);
      } catch {
        // ignore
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
        console.warn("Thumbnails stage: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
