/**
 * Ingest stage: validate uploaded video and store duration (and optional metadata).
 * Day 5 Task 2 — see docs/day5_tasks.md.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtemp, rm } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { downloadToFile } from "../../lib/storage";

const execFileAsync = promisify(execFile);

export interface IngestMetadata {
  durationSeconds: number;
}

/** Use FFPROBE_PATH from .env if set (e.g. /opt/homebrew/bin/ffprobe), else "ffprobe" from PATH. */
function getFfprobePath(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

/**
 * Get video duration in seconds using ffprobe.
 * Requires ffprobe (from FFmpeg) to be installed; set FFPROBE_PATH in .env if the worker can't find it on PATH.
 */
async function getVideoDurationSeconds(videoPath: string): Promise<number> {
  let stdout: string;
  const ffprobePath = getFfprobePath();
  try {
    const result = await execFileAsync(
      ffprobePath,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
      ],
      { encoding: "utf8", maxBuffer: 10 * 1024 }
    );
    stdout = result.stdout;
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    if (code === "ENOENT") {
      throw new Error(
        "ffprobe not found. Install FFmpeg (e.g. brew install ffmpeg). If it's installed but the worker still fails, set FFPROBE_PATH in .env to the full path (run 'which ffprobe' in your terminal and use that path)."
      );
    }
    throw err;
  }

  const trimmed = stdout.trim();
  const duration = parseFloat(trimmed);
  if (!Number.isFinite(duration) || duration < 0) {
    throw new Error(`ffprobe returned invalid duration: ${trimmed}`);
  }
  return duration;
}

/**
 * Run the ingest stage for a job: download source video, read duration, update project.
 * Supports upload-based projects (sourceStorageKey). URL-based (sourceUrl) can be added later.
 */
export async function runIngestStage(jobId: string): Promise<IngestMetadata> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }
  if (!job.project) {
    throw new Error(`Project not found for job: ${jobId}`);
  }

  const project = job.project;
  const storageKey = project.sourceStorageKey;
  const sourceUrl = project.sourceUrl;

  if (!storageKey && !sourceUrl) {
    throw new Error(
      `Project ${project.id} has no source (sourceStorageKey or sourceUrl). Upload a video first.`
    );
  }

  let videoPath: string;
  let tempDir: string | null = null;

  try {
    if (storageKey) {
      // Download from S3 to a temp file
      tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-ingest-"));
      videoPath = path.join(tempDir, path.basename(storageKey) || "video");
      await downloadToFile({ key: storageKey, destinationPath: videoPath });
    } else {
      // URL-based: for MVP we don't support downloading from URL yet; could use fetch + write
      throw new Error("URL-based project source not yet supported in ingest");
    }

    const durationSeconds = await getVideoDurationSeconds(videoPath);
    const durationRounded = Math.round(durationSeconds);

    await prisma.project.update({
      where: { id: project.id },
      data: {
        durationSeconds: durationRounded,
        status: "processing",
      },
    });

    return { durationSeconds: durationRounded };
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Ingest: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
