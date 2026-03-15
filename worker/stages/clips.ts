/**
 * Clips stage: from chapters + moments, render trimmed 9:16/1:1 clips, SRT per clip, optional hook.
 * Day 7 Task 7 — see docs/day7_tasks.md.
 */
import { mkdtemp, rm, unlink } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "../../lib/db";
import { downloadToFile, uploadFile, uploadBuffer } from "../../lib/storage";
import { buildClipSpecs } from "../../lib/clips/specs";
import type { ClipSpec } from "../../lib/clips/specs";
import { renderClip, type ClipAspectRatio } from "../../lib/clips/ffmpeg";
import { generateHookForClip } from "../../lib/clips/hooks";
import { transcriptSegmentsToSrtForSegment } from "../../lib/captions/srt";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_CLIPS,
  PLATFORM_JOB_LEVEL,
  type TranscriptPayload,
  type AnalysisChaptersPayload,
  type AnalysisMomentsPayload,
  type ClipItem,
  type ClipsPayload,
} from "../../lib/job-output-types";

type JobConfig = { outputTypes?: string[]; platforms?: string[] };

const CLIPS_KEY_PREFIX = "jobs";

function aspectForPlatform(platform: string): ClipAspectRatio {
  return platform === "linkedin" ? "1:1" : "9:16";
}

/**
 * Run the clips stage: build specs from chapters/moments, render each clip, upload video + SRT, upsert JobOutput.
 * Skips if job config does not request "clips".
 */
export async function runClipsStage(jobId: string): Promise<void> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { project: true },
  });

  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }

  const config = job.config as JobConfig | null;
  const outputTypes = Array.isArray(config?.outputTypes) ? (config.outputTypes as string[]) : [];
  if (!outputTypes.includes("clips")) {
    return;
  }

  const platforms = Array.isArray(config?.platforms) ? (config.platforms as string[]) : [];
  if (!platforms.length) {
    return;
  }

  const [transcriptOutput, chaptersOutput, momentsOutput] = await Promise.all([
    prisma.jobOutput.findUnique({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_TRANSCRIPT,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
    }),
    prisma.jobOutput.findUnique({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
    }),
    prisma.jobOutput.findUnique({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_ANALYSIS_MOMENTS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
    }),
  ]);

  if (!transcriptOutput) {
    throw new Error(`No transcript found for job ${jobId}. Run transcription stage first.`);
  }
  if (!chaptersOutput) {
    throw new Error(`No chapters found for job ${jobId}. Run analysis stage first.`);
  }
  if (!momentsOutput) {
    throw new Error(`No moments found for job ${jobId}. Run analysis stage first.`);
  }

  const transcript = transcriptOutput.payload as unknown as TranscriptPayload;
  const chapters = chaptersOutput.payload as unknown as AnalysisChaptersPayload;
  const moments = momentsOutput.payload as unknown as AnalysisMomentsPayload;
  if (!transcript?.segments || !chapters?.chapters || !moments?.moments) {
    throw new Error(`Invalid transcript, chapters, or moments payload for job ${jobId}`);
  }

  const project = job.project!;
  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    throw new Error(`Project ${project.id} has no sourceStorageKey. Upload a video first.`);
  }

  const specs = buildClipSpecs(chapters.chapters, moments.moments, platforms);
  if (!specs.length) {
    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_CLIPS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId,
        outputType: OUTPUT_TYPE_CLIPS,
        platform: PLATFORM_JOB_LEVEL,
        payload: { clips: [] } as object,
      },
      update: {
        payload: { clips: [] } as object,
        updatedAt: new Date(),
      },
    });
    return;
  }

  let tempDir: string | null = null;

  try {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-clips-"));
    const videoPath = path.join(tempDir, path.basename(storageKey) || "source");
    await downloadToFile({ key: storageKey, destinationPath: videoPath });

    const clipItems: ClipItem[] = [];

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i] as ClipSpec;
      const clipOutPath = path.join(tempDir, `clip-${i}.mp4`);

      await renderClip({
        sourcePath: videoPath,
        startSeconds: spec.startTime,
        endSeconds: spec.endTime,
        aspectRatio: aspectForPlatform(spec.platform),
        outputPath: clipOutPath,
      });

      const videoKey = `${CLIPS_KEY_PREFIX}/${jobId}/outputs/clips/${i}.mp4`;
      await uploadFile({
        key: videoKey,
        filePath: clipOutPath,
        contentType: "video/mp4",
      });

      const segmentsInRange = transcript.segments.filter(
        (s) => s.end > spec.startTime && s.start < spec.endTime
      );
      const srtContent = transcriptSegmentsToSrtForSegment(
        transcript.segments,
        spec.startTime,
        spec.endTime
      );
      let srtStorageKey: string | undefined;
      if (srtContent) {
        srtStorageKey = `${CLIPS_KEY_PREFIX}/${jobId}/outputs/clips/${i}.srt`;
        await uploadBuffer({
          key: srtStorageKey,
          body: srtContent,
          contentType: "application/x-subrip",
        });
      }

      const hook = await generateHookForClip(segmentsInRange, spec.platform, spec.label);

      clipItems.push({
        videoStorageKey: videoKey,
        srtStorageKey,
        hook: hook || undefined,
        platform: spec.platform,
        startTime: spec.startTime,
        endTime: spec.endTime,
        source: spec.source,
        label: spec.label,
      });

      try {
        await unlink(clipOutPath);
      } catch {
        // ignore
      }
    }

    const clipsPayload: ClipsPayload = { clips: clipItems };

    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId,
          outputType: OUTPUT_TYPE_CLIPS,
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId,
        outputType: OUTPUT_TYPE_CLIPS,
        platform: PLATFORM_JOB_LEVEL,
        payload: clipsPayload as object,
      },
      update: {
        payload: clipsPayload as object,
        updatedAt: new Date(),
      },
    });
  } finally {
    if (tempDir) {
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch (e) {
        console.warn("Clips stage: failed to remove temp dir", tempDir, e);
      }
    }
  }
}
