/**
 * Prepare candidate frames for a project after video upload.
 * Extracts one frame every 5 seconds (low res for listing); stores metadata in project.candidateFrames.
 * Presents all captured frames up to MAX_CANDIDATE_FRAMES. Full-res for selected frames at job start (resolve-thumbnail-frames).
 * Enqueued from upload-complete (no Job record).
 */
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtemp, rm } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { extractCandidateFrames } from "../../lib/thumbnails/frames";

const execFileAsync = promisify(execFile);

function getFfprobePath(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

async function getVideoDurationSeconds(videoPath: string): Promise<number> {
  const { stdout } = await execFileAsync(
    getFfprobePath(),
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath],
    { encoding: "utf8", maxBuffer: 10 * 1024 }
  );
  const duration = parseFloat(stdout.trim());
  return Number.isFinite(duration) && duration >= 0 ? duration : 0;
}

/** Capture frames every 5 seconds and present all (capped). No diversity/sharness reduction. */
const FRAME_INTERVAL_SECONDS = 5;
const MAX_CANDIDATE_FRAMES = 60;
/** Lower resolution for analysis (faster extraction). Full-res only at job start for selected frames. */
const ANALYSIS_FRAME_MAX_WIDTH = 640;

export interface CandidateFrameMeta {
  timeSeconds: number;
  sharpnessScore?: number;
}

const EXISTING_TIME_NEAR_SECONDS = 3;

export interface PrepareFramesOptions {
  /** When true, extract additional frames not overlapping existing candidate times; append to candidateFrames. */
  append?: boolean;
}

async function setProgress(projectId: string, progress: number, step: string): Promise<void> {
  await prisma.project.update({
    where: { id: projectId },
    data: { candidateFramesProgress: progress, candidateFramesStep: step },
  });
}

/**
 * Run prepare-frames for a project: download video, extract diverse sharp frames, upload to S3, set project.candidateFrames.
 * When append is true, filters out times near existing frames and appends new ones.
 */
export async function runPrepareFramesStage(
  projectId: string,
  options?: PrepareFramesOptions
): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) {
    throw new Error(`Project not found: ${projectId}`);
  }

  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    throw new Error(`Project ${projectId} has no sourceStorageKey`);
  }

  const append = options?.append === true;
  const existingMeta: CandidateFrameMeta[] = append && Array.isArray(project.candidateFrames)
    ? (project.candidateFrames as unknown) as CandidateFrameMeta[]
    : [];
  const existingTimes = existingMeta.map((m) => m.timeSeconds);

  let tempDir: string | null = null;

  try {
    await setProgress(projectId, 5, "Downloading video…");
    const videoPath = await getProjectVideoPath(projectId, storageKey);
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-prepare-frames-"));

    await setProgress(projectId, 20, "Reading video…");
    let durationSeconds = project.durationSeconds ?? 0;
    if (durationSeconds <= 0) {
      durationSeconds = await getVideoDurationSeconds(videoPath);
      await prisma.project.update({
        where: { id: projectId },
        data: { durationSeconds: Math.round(durationSeconds) },
      });
    }

    await setProgress(projectId, 25, "Extracting frames…");
    const candidates = await extractCandidateFrames(videoPath, durationSeconds, {
      intervalSeconds: FRAME_INTERVAL_SECONDS,
      useSceneDetection: false,
      outputDir: tempDir,
      maxWidth: ANALYSIS_FRAME_MAX_WIDTH,
    });

    let toProcess = candidates;
    if (append && existingTimes.length > 0) {
      toProcess = candidates.filter((c) => {
        const t = c.timeSeconds;
        return !existingTimes.some((e) => Math.abs(e - t) < EXISTING_TIME_NEAR_SECONDS);
      });
    }

    if (toProcess.length === 0) {
      await prisma.project.update({
        where: { id: projectId },
        data: {
          candidateFrames: (append ? existingMeta : []) as object,
          candidateFramesStatus: "ready",
          candidateFramesError: null,
          candidateFramesProgress: null,
          candidateFramesStep: null,
        },
      });
      return;
    }

    await setProgress(projectId, 55, "Preparing frame list…");
    const capped = toProcess.slice(0, MAX_CANDIDATE_FRAMES);
    const newMeta: CandidateFrameMeta[] = capped.map((f) => ({
      timeSeconds: f.timeSeconds,
      sharpnessScore: undefined,
    }));
    const combined = append ? [...existingMeta, ...newMeta] : newMeta;
    const meta = combined.slice(0, MAX_CANDIDATE_FRAMES);

    await prisma.project.update({
      where: { id: projectId },
      data: {
        candidateFrames: meta as unknown as object,
        candidateFramesStatus: "ready",
        candidateFramesError: null,
        candidateFramesProgress: null,
        candidateFramesStep: null,
      },
    });
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Prepare-frames: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
