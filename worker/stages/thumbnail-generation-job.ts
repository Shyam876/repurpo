import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import os from "os";
import { mkdtemp, rm, readFile } from "fs/promises";

import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { getSharpnessScoreFromBuffer } from "../../lib/thumbnails/sharpness";
import { uploadBuffer } from "../../lib/storage";

import {
  ThumbnailBriefSchema,
  THUMBNAIL_ARCHETYPES,
  THUMBNAIL_BRIEF_SCHEMA_VERSION,
  THUMBNAIL_VARIANT_TYPES,
  type ThumbnailArchetype,
  type ThumbnailVariantType,
  type ThumbnailEmotionTarget,
} from "../../lib/thumbnail/contracts/ThumbnailBrief";

import { renderThumbnailVariantImage } from "../../lib/thumbnail/render/render-variant";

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

function countWords(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function truncateHeadlineTo7Words(title?: string | null): string {
  const raw = (title ?? "").trim();
  if (!raw) return "Make Thumbnails Fast";

  // Hard cap to 7 words (contract enforced too).
  const parts = raw.split(/\s+/).filter(Boolean);
  const capped = parts.slice(0, 7).join(" ");
  return capped || "Make Thumbnails Fast";
}

async function setJobStatus(options: {
  thumbnailJobId: string;
  status: string;
  progress?: number;
  estimatedSecondsRemaining?: number;
  error?: string | null;
}): Promise<void> {
  await prisma.thumbnailGenerationJob.update({
    where: { id: options.thumbnailJobId },
    data: {
      status: options.status as any,
      progress: options.progress,
      estimatedSecondsRemaining: options.estimatedSecondsRemaining,
      error: options.error ?? undefined,
    },
  });
}

function defaultArchetype(): ThumbnailArchetype {
  return THUMBNAIL_ARCHETYPES.includes("text_dominant" as ThumbnailArchetype)
    ? ("text_dominant" as ThumbnailArchetype)
    : THUMBNAIL_ARCHETYPES[0]!;
}

function defaultEmotionTarget(): ThumbnailEmotionTarget {
  return "curiosity";
}

function defaultVariantOrder(): ThumbnailVariantType[] {
  // Must be exactly from allowed type set; contract validation will enforce uniqueness + length=4.
  return Array.from(THUMBNAIL_VARIANT_TYPES) as ThumbnailVariantType[];
}

export async function runThumbnailGenerationJobStage(
  thumbnailJobId: string
): Promise<void> {
  const job = await prisma.thumbnailGenerationJob.findUnique({
    where: { id: thumbnailJobId },
    include: { project: true, user: true },
  });

  if (!job) throw new Error(`ThumbnailGenerationJob not found: ${thumbnailJobId}`);
  if (!job.userId) throw new Error(`ThumbnailGenerationJob missing userId: ${thumbnailJobId}`);

  if (!job.projectId || !job.project) {
    await setJobStatus({ thumbnailJobId, status: "failed", error: "Missing projectId for thumbnail job" });
    throw new Error(`Thumbnail job ${thumbnailJobId} has no projectId`);
  }

  const project = job.project;
  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    await setJobStatus({
      thumbnailJobId,
      status: "failed",
      error: "Project has no uploaded source video yet (missing sourceStorageKey)",
    });
    throw new Error(`Project ${project.id} has no sourceStorageKey`);
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-thumb-phase0-"));

  try {
    await setJobStatus({
      thumbnailJobId,
      status: "extracting_frames",
      progress: 5,
      estimatedSecondsRemaining: 45,
    });

    const videoPath = await getProjectVideoPath(project.id, storageKey);
    let durationSeconds = project.durationSeconds ?? 0;
    if (durationSeconds <= 0) {
      durationSeconds = await getVideoDurationSeconds(videoPath);
    }

    const t0 = 0;
    const t1 = durationSeconds > 0 ? durationSeconds * 0.33 : 3;
    const t2 = durationSeconds > 0 ? durationSeconds * 0.66 : 7;
    const t3 = durationSeconds > 0 ? Math.max(0, durationSeconds * 0.9 - 0.2) : 10;

    const timestampsSeconds = [t0, t1, t2, t3].map((t) => Math.max(0, Number.isFinite(t) ? t : 0));

    // Extract 4 frames and persist them (Phase 0 DB scaffolding).
    const extracted: Array<{ timeSeconds: number; localPath: string; sharpnessScore: number; frameRowId: string }> = [];

    for (let i = 0; i < timestampsSeconds.length; i++) {
      const timeSeconds = timestampsSeconds[i]!;
      const frameLocalPath = path.join(tempDir, `frame_${i}.png`);

      await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: frameLocalPath, maxWidth: 640 });
      const buf = await readFile(frameLocalPath);
      const sharpnessScore = await getSharpnessScoreFromBuffer(buf);

      const timestampMs = Math.round(timeSeconds * 1000);
      const storagePath = `creator/${job.userId}/video/${project.id}/thumb_phase0/frames/${timestampMs}.png`;
      await uploadBuffer({
        key: storagePath,
        body: buf,
        contentType: "image/png",
      });

      const frameRow = await prisma.videoFrame.create({
        data: {
          userId: job.userId,
          timestampMs,
          storagePath,
          source: "extract_candidate",
          sharpnessScore,
        },
      });

      extracted.push({
        timeSeconds,
        localPath: frameLocalPath,
        sharpnessScore,
        frameRowId: frameRow.id,
      });
    }

    await setJobStatus({
      thumbnailJobId,
      status: "scoring",
      progress: 25,
      estimatedSecondsRemaining: 30,
    });

    extracted.sort((a, b) => b.sharpnessScore - a.sharpnessScore);
    const primary = extracted[0]!;
    const secondary = extracted[1] ?? extracted[0]!;

    // Pick a deterministic (placeholder) taste/brief baseline for Phase 0.
    await setJobStatus({
      thumbnailJobId,
      status: "generating_brief",
      progress: 55,
      estimatedSecondsRemaining: 18,
    });

    const archetype = defaultArchetype();
    const emotionTarget = defaultEmotionTarget();

    const headlineText = truncateHeadlineTo7Words(project.title);
    const subText: string | undefined = undefined;

    const briefDraft = {
      schemaVersion: THUMBNAIL_BRIEF_SCHEMA_VERSION,
      headline_text: headlineText,
      sub_text: subText,
      emotion_target: emotionTarget,
      archetype,
      face_prominence: 0.5,
      text_size_ratio: 1.0,
      colour_temperature: "neutral",
      contrast_level: "auto",
      font_weight: "bold",
      primary_frame_id: primary.frameRowId,
      secondary_frame_id: secondary.frameRowId,
      variants: defaultVariantOrder().map((variant_type) => ({ variant_type })),
    };

    const brief = ThumbnailBriefSchema.parse(briefDraft);

    const createdBrief = await prisma.thumbnailBrief.create({
      data: {
        userId: job.userId,
        schemaVersion: brief.schemaVersion,
        headlineText: brief.headline_text,
        subText: brief.sub_text ?? null,
        emotionTarget: brief.emotion_target,
        archetype: brief.archetype,
        faceProminence: brief.face_prominence ?? null,
        textSizeRatio: brief.text_size_ratio ?? null,
        colourTemperature: brief.colour_temperature ?? null,
        contrastLevel: brief.contrast_level ?? null,
        fontWeight: brief.font_weight ?? null,
        primaryFrameId: brief.primary_frame_id ?? null,
        secondaryFrameId: brief.secondary_frame_id ?? null,
        generationJobId: thumbnailJobId,
      },
    });

    // Link the extracted evidence frames to this brief so we can efficiently
    // query "top-scored frames per brief" and reconstruct evidence later.
    await prisma.videoFrame.updateMany({
      where: {
        id: { in: extracted.map((e) => e.frameRowId) },
      },
      data: { briefId: createdBrief.id },
    });

    // Persist variants (exactly 4).
    const variants = await Promise.all(
      defaultVariantOrder().map((variantType) =>
        prisma.thumbnailVariant.create({
          data: {
            userId: job.userId,
            briefId: createdBrief.id,
            variantType,
            sourceFrameId: primary.frameRowId,
            backgroundTreatment: null,
            renderTextColour: null,
            textSizeRatioOverride: null,
            fontWeightOverride: null,
            imageStorageKey: null,
            imageContrastRatio: null,
          },
        })
      )
    );

    await prisma.thumbnailGenerationJob.update({
      where: { id: thumbnailJobId },
      data: { variantIds: variants.map((v) => v.id) },
    });

    await setJobStatus({
      thumbnailJobId,
      status: "composing",
      progress: 75,
      estimatedSecondsRemaining: 8,
    });

    // Phase 0 composing: render variants from the primary frame.
    const primaryFrameLocalPath = primary.localPath;

    for (const variant of variants) {
      const renderResult = await renderThumbnailVariantImage({
        sourceImagePath: primaryFrameLocalPath,
        headlineText: brief.headline_text,
        subText: brief.sub_text,
        variantType: variant.variantType as ThumbnailVariantType,
      });

      const imageKey = `creator/${job.userId}/video/${project.id}/thumb_phase0/${createdBrief.id}/variant_${variant.variantType}.png`;
      const buf = renderResult.buffer;

      await uploadBuffer({
        key: imageKey,
        body: buf,
        contentType: "image/png",
      });

      await prisma.thumbnailVariant.update({
        where: { id: variant.id },
        data: {
          imageStorageKey: imageKey,
          imageContrastRatio: renderResult.contrastRatioUsed,
          renderTextColour: renderResult.renderTextColour,
          backgroundTreatment: renderResult.backgroundTreatment,
        },
      });
    }

    await prisma.thumbnailGenerationJob.update({
      where: { id: thumbnailJobId },
      data: {
        status: "complete",
        progress: 100,
        estimatedSecondsRemaining: 0,
        briefId: createdBrief.id,
        error: null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.thumbnailGenerationJob.update({
      where: { id: thumbnailJobId },
      data: {
        status: "failed",
        error: message.slice(0, 1000),
      },
    });
    throw err;
  } finally {
    try {
      await rm(tempDir, { recursive: true, force: true });
    } catch {
      // ignore temp dir removal errors
    }
  }
}

