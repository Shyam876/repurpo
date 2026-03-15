/**
 * Resolve thumbnail frames: when job config has thumbnailFrames with timeSeconds (no storageKey),
 * extract each frame from the project video at full resolution and upload to S3, then update job config with storageKeys.
 * Runs before thumbnails and posters stages so they receive storageKey as before.
 */
import { mkdtemp, rm, readFile } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { uploadBuffer } from "../../lib/storage";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";

const JOBS_FRAMES_PREFIX = "jobs";

type ConfigWithTime = { timeSeconds: number; role: string };
type ConfigWithKey = { storageKey: string; role: string };

function isTimeBased(
  frames: Array<{ timeSeconds?: number; storageKey?: string; role: string }>
): frames is ConfigWithTime[] {
  return frames.length > 0 && typeof frames[0]?.timeSeconds === "number";
}

export async function runResolveThumbnailFramesStage(jobId: string): Promise<void> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job?.project) {
    throw new Error(`Job or project not found: ${jobId}`);
  }

  const config = job.config as {
    thumbnailFrames?: Array<{ timeSeconds?: number; storageKey?: string; role: string }>;
  } | null;

  const thumbnailFrames = Array.isArray(config?.thumbnailFrames) ? config.thumbnailFrames : [];
  if (thumbnailFrames.length === 0 || !isTimeBased(thumbnailFrames)) {
    return;
  }

  const project = job.project;
  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    throw new Error(`Project ${project.id} has no sourceStorageKey`);
  }

  let tempDir: string | null = null;
  try {
    const videoPath = await getProjectVideoPath(project.id, storageKey);
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-resolve-frames-"));

    const resolved: ConfigWithKey[] = [];
    for (let i = 0; i < thumbnailFrames.length; i++) {
      const f = thumbnailFrames[i]!;
      const outPath = path.join(tempDir, `frame_${i}.png`);
      await extractFrame({
        sourcePath: videoPath,
        timeSeconds: f.timeSeconds,
        outputPath: outPath,
        // no maxWidth = full resolution
      });
      const buf = await readFile(outPath);
      const key = `${JOBS_FRAMES_PREFIX}/${jobId}/inputs/frames/${i}.png`;
      await uploadBuffer({
        key,
        body: buf,
        contentType: "image/png",
      });
      resolved.push({ storageKey: key, role: f.role });
    }

    const updatedConfig = {
      ...config,
      thumbnailFrames: resolved,
    };
    await prisma.job.update({
      where: { id: jobId },
      data: { config: updatedConfig as object },
    });
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Resolve-thumbnail-frames: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
