import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import os from "os";
import { mkdtemp, rm, readFile } from "fs/promises";
import sharp from "sharp";

import { prisma } from "../../lib/db";
import { getProjectVideoPath } from "../../lib/video-cache";
import { extractFrame } from "../../lib/thumbnails/ffmpeg";
import { getSceneChangeTimes } from "../../lib/thumbnails/frames";
import { getSharpnessScore, getSharpnessScoreFromBuffer } from "../../lib/thumbnails/sharpness";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import {
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_TRANSCRIPT,
  PLATFORM_JOB_LEVEL,
  type AnalysisMomentsPayload,
  type AnalysisChaptersPayload,
  type TranscriptPayload,
} from "../../lib/job-output-types";

import {
  ThumbnailBriefSchema,
  THUMBNAIL_VARIANT_TYPES,
  type ThumbnailVariantType,
} from "../../lib/thumbnail/contracts/ThumbnailBrief";
import { mapCreatorTasteModelToContract } from "../../lib/thumbnail/serialize/mapCreatorTasteModelToContract";
import { composeTrackCVariant } from "../../lib/thumbnail/render/trackc-composer";
import { renderThumbnailVariantImage } from "../../lib/thumbnail/render/render-variant";
import { scoreCandidateAssets, type CandidateAsset } from "../../lib/thumbnail/trackb/frame-scoring";
import { generateThumbnailBrief } from "../../lib/thumbnail/trackb/strategy-generator";
import { logThumbnailObs } from "../../lib/observability/thumbnail-events";
import { isHybridThumbnailPipelineEnabled } from "../../lib/thumbnail/feature-flags";
import { THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION } from "../../lib/thumbnail/contracts/ThumbnailBriefHybrid";
import { runHybridPipelineForBrief } from "../../lib/thumbnail/hybrid/pipeline/run-hybrid-pipeline";
import { loadVideoContentContext } from "../../lib/thumbnail/trackb/video-content-context";
import { classifyUiFrame } from "../../lib/thumbnail/trackb/ui-frame-classifier";
import { scoreFrameForDisplay } from "../../lib/thumbnail/trackb/display-scoring";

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

function defaultVariantOrder(): ThumbnailVariantType[] {
  return Array.from(THUMBNAIL_VARIANT_TYPES) as ThumbnailVariantType[];
}

function dedupeByTimeWindowSeconds<T extends { timeSeconds: number }>(items: T[], windowSeconds = 2): T[] {
  const sorted = [...items].sort((a, b) => a.timeSeconds - b.timeSeconds);
  const out: T[] = [];
  for (const item of sorted) {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(item.timeSeconds - prev.timeSeconds) >= windowSeconds) out.push(item);
  }
  return out;
}

type TimedCandidate = {
  timeSeconds: number;
  source: "scene" | "audio_peak";
  preQuality: number;
};

function mergeAndDedupeCandidates(candidates: TimedCandidate[], windowSeconds = 2): TimedCandidate[] {
  const sorted = [...candidates].sort((a, b) => a.timeSeconds - b.timeSeconds);
  const out: TimedCandidate[] = [];
  for (const c of sorted) {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(c.timeSeconds - prev.timeSeconds) >= windowSeconds) {
      out.push(c);
      continue;
    }
    // Tie-break by pre-score quality; then source priority; then earlier timestamp.
    const sourcePriority = (s: TimedCandidate["source"]) => (s === "audio_peak" ? 2 : 1);
    const replace =
      c.preQuality > prev.preQuality ||
      (c.preQuality === prev.preQuality && sourcePriority(c.source) > sourcePriority(prev.source)) ||
      (c.preQuality === prev.preQuality &&
        sourcePriority(c.source) === sourcePriority(prev.source) &&
        c.timeSeconds < prev.timeSeconds);
    if (replace) out[out.length - 1] = c;
  }
  return out;
}

function deriveAudioMarkerTimesFromTranscript(transcript: TranscriptPayload | null): number[] {
  if (!transcript?.segments?.length) return [];
  const tokenRegex = /\b(look|wait|actually|important|breaking|secret|truth|but|however|now)\b|!/i;
  return transcript.segments
    .filter((s) => tokenRegex.test(s.text ?? ""))
    .map((s) => s.start)
    .filter((n) => Number.isFinite(n) && n >= 0);
}

function classifyPhotoQualityWarning(faceDetected: boolean, sharpness: number): string | null {
  if (!faceDetected && sharpness < 100) return "no_face_detected_and_soft";
  if (!faceDetected) return "no_face_detected";
  if (sharpness < 100) return "soft_focus";
  return null;
}

function confidenceRoles(archetypeConfidence: number): Record<ThumbnailVariantType, "on_brand" | "contrast" | "experimental"> {
  if (archetypeConfidence > 0.8) {
    return { safe: "on_brand", bold: "on_brand", curiosity_gap: "contrast", minimal: "experimental" };
  }
  if (archetypeConfidence >= 0.5) {
    return { safe: "on_brand", bold: "contrast", curiosity_gap: "contrast", minimal: "experimental" };
  }
  return { safe: "on_brand", bold: "contrast", curiosity_gap: "experimental", minimal: "contrast" };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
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

  const hybridBriefEarly = await prisma.thumbnailBrief.findFirst({
    where: { generationJobId: thumbnailJobId, schemaVersion: THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION },
  });
  if (hybridBriefEarly && isHybridThumbnailPipelineEnabled()) {
    await runHybridPipelineForBrief({
      thumbnailJobId,
      briefId: hybridBriefEarly.id,
      userId: job.userId,
      projectId: project.id,
    });
    return;
  }

  const existingBrief = await prisma.thumbnailBrief.findFirst({
    where: {
      generationJobId: thumbnailJobId,
      schemaVersion: { not: THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION },
    },
    select: { id: true },
  });
  if (existingBrief) {
    await prisma.thumbnailVariant.deleteMany({ where: { briefId: existingBrief.id } });
    await prisma.videoFrame.updateMany({ where: { briefId: existingBrief.id }, data: { briefId: null } });
    await prisma.videoPhoto.updateMany({ where: { briefId: existingBrief.id }, data: { briefId: null } });
    await prisma.thumbnailBrief.delete({ where: { id: existingBrief.id } });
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

    // Prefer transcript on the main process job (not the artifact-pipeline root job) so Tier A+B
    // clone + processJob outputs stay consistent. Fall back to any job (e.g. artifact-only).
    let transcriptJobOutput = await prisma.jobOutput.findFirst({
      where: {
        outputType: OUTPUT_TYPE_TRANSCRIPT,
        platform: PLATFORM_JOB_LEVEL,
        job: {
          projectId: project.id,
          createdAt: { lte: job.createdAt },
          parentJobId: null,
          pipelineRootFor: { is: null },
        },
      },
      orderBy: { createdAt: "desc" },
      select: { jobId: true, payload: true },
    });
    if (!transcriptJobOutput) {
      transcriptJobOutput = await prisma.jobOutput.findFirst({
        where: {
          outputType: OUTPUT_TYPE_TRANSCRIPT,
          platform: PLATFORM_JOB_LEVEL,
          job: {
            projectId: project.id,
            createdAt: { lte: job.createdAt },
            parentJobId: null,
          },
        },
        orderBy: { createdAt: "desc" },
        select: { jobId: true, payload: true },
      });
    }
    let sourceJobId: string;
    let transcriptPayload: TranscriptPayload;
    let chaptersPayload: AnalysisChaptersPayload | null;
    let momentsPayload: AnalysisMomentsPayload | null;

    if (transcriptJobOutput) {
      sourceJobId = transcriptJobOutput.jobId;
      const [chaptersOut, momentsOut] = await Promise.all([
        prisma.jobOutput.findUnique({
          where: {
            jobId_outputType_platform: {
              jobId: sourceJobId,
              outputType: OUTPUT_TYPE_ANALYSIS_CHAPTERS,
              platform: PLATFORM_JOB_LEVEL,
            },
          },
        }),
        prisma.jobOutput.findUnique({
          where: {
            jobId_outputType_platform: {
              jobId: sourceJobId,
              outputType: OUTPUT_TYPE_ANALYSIS_MOMENTS,
              platform: PLATFORM_JOB_LEVEL,
            },
          },
        }),
      ]);
      transcriptPayload = transcriptJobOutput.payload as unknown as TranscriptPayload;
      chaptersPayload = (chaptersOut?.payload ?? null) as AnalysisChaptersPayload | null;
      momentsPayload = (momentsOut?.payload ?? null) as AnalysisMomentsPayload | null;
    } else {
      const requireTranscript =
        process.env.THUMBNAIL_REQUIRE_TRANSCRIPT?.trim().toLowerCase() === "true";
      if (requireTranscript) {
        const msg =
          "No transcript for this project. Finish upload + artifact pipeline or process job first (or disable THUMBNAIL_REQUIRE_TRANSCRIPT).";
        await setJobStatus({ thumbnailJobId, status: "failed", error: msg });
        throw new Error(msg);
      }

      // Fresh-project fallback: allow thumbnail generation to proceed without pre-existing
      // transcript/analysis artifacts. We use deterministic empty payloads and still
      // create a source Job row so Track B evidence outputs remain relationally valid.
      console.warn(
        `[thumbnail ${thumbnailJobId}] No transcript JobOutput for project ${project.id}; using empty transcript fallback`
      );
      const sourceJob = await prisma.job.create({
        data: {
          projectId: project.id,
          status: "completed",
          config: { outputTypes: ["thumbnails"], platforms: [] },
          startedAt: new Date(),
          completedAt: new Date(),
        },
        select: { id: true },
      });
      sourceJobId = sourceJob.id;
      transcriptPayload = { segments: [] };
      chaptersPayload = null;
      momentsPayload = null;
      await prisma.jobOutput.create({
        data: {
          jobId: sourceJobId,
          outputType: OUTPUT_TYPE_TRANSCRIPT,
          platform: PLATFORM_JOB_LEVEL,
          payload: transcriptPayload as unknown as object,
        },
      });
    }

    // Retry-safe idempotency: remove any candidate rows from prior attempts for this thumbnail job.
    await prisma.videoFrame.deleteMany({
      where: {
        userId: job.userId,
        source: { startsWith: `trackb:${thumbnailJobId}:` },
      },
    });

    // Two-pass extraction: true scene boundaries + transcript-derived audio markers.
    const sceneTimes = dedupeByTimeWindowSeconds(
      (await getSceneChangeTimes(videoPath, 0.4)).map((t) => ({ timeSeconds: Math.max(0, t) })),
      2
    ).map((x) => x.timeSeconds);
    const structural = sceneTimes.length > 0 ? sceneTimes : [0, durationSeconds * 0.33, durationSeconds * 0.66, Math.max(0, durationSeconds * 0.9)];
    const audioMarkers = deriveAudioMarkerTimesFromTranscript(transcriptPayload);
    const markerSample = audioMarkers.slice(0, 80).map((s) => Math.max(0, s));
    const mergedCandidates = mergeAndDedupeCandidates(
      [
        ...structural.map((s) => ({ timeSeconds: s, source: "scene" as const, preQuality: 0.55 })),
        ...markerSample.map((s) => ({ timeSeconds: s, source: "audio_peak" as const, preQuality: 0.85 })),
      ],
      2
    ).slice(0, 120);

    const extracted: Array<{ timeSeconds: number; localPath: string; sharpnessScore: number; frameRowId: string }> = [];
    for (let i = 0; i < mergedCandidates.length; i++) {
      const cand = mergedCandidates[i]!;
      const timeSeconds = cand.timeSeconds;
      const frameLocalPath = path.join(tempDir, `frame_${i}.png`);
      await extractFrame({ sourcePath: videoPath, timeSeconds, outputPath: frameLocalPath, maxWidth: 640 });
      const buf = await readFile(frameLocalPath);
      const sharpnessScore = await getSharpnessScoreFromBuffer(buf);
      const timestampMs = Math.round(timeSeconds * 1000);
      const storagePath = `creator/${job.userId}/video/${project.id}/thumb_phase2/frames/${timestampMs}.png`;
      await uploadBuffer({ key: storagePath, body: buf, contentType: "image/png" });
      const frameRow = await prisma.videoFrame.create({
        data: {
          userId: job.userId,
          timestampMs,
          storagePath,
          source: `trackb:${thumbnailJobId}:${cand.source}`,
          sharpnessScore,
        },
      });
      extracted.push({ timeSeconds, localPath: frameLocalPath, sharpnessScore, frameRowId: frameRow.id });
    }

    const candidatePhotos = await prisma.videoPhoto.findMany({
      where: { userId: job.userId, source: `uploaded_photo:${project.id}` },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    const photoAssets: CandidateAsset[] = [];
    for (let i = 0; i < candidatePhotos.length; i++) {
      const photo = candidatePhotos[i]!;
      const localPath = path.join(tempDir, `photo_${i}.png`);
      await downloadToFile({ key: photo.storagePath, destinationPath: localPath });
      const meta = await sharp(localPath).metadata();
      const sharpness = await getSharpnessScore(localPath);
      const faceDetected = (meta.width ?? 0) >= 320 && (meta.height ?? 0) >= 320;
      const qualityWarning = classifyPhotoQualityWarning(faceDetected, sharpness);
      await prisma.videoPhoto.update({
        where: { id: photo.id },
        data: {
          faceDetected,
          qualityWarning,
          score: 0.85 + Math.min(0.1, sharpness / 2000),
        },
      });
      photoAssets.push({
        kind: "photo",
        id: photo.id,
        timestampMs: null,
        localPath,
        source: "uploaded_photo",
        baseScoreBoost: 0.85 * 0.15,
      });
    }

    await setJobStatus({
      thumbnailJobId,
      status: "scoring",
      progress: 25,
      estimatedSecondsRemaining: 30,
    });

    const scored = await scoreCandidateAssets({
      assets: [
        ...extracted.map((e) => ({
          kind: "frame" as const,
          id: e.frameRowId,
          timestampMs: Math.round(e.timeSeconds * 1000),
          localPath: e.localPath,
          source: "video_frame",
        })),
        ...photoAssets,
      ],
      transcript: transcriptPayload,
      moments: momentsPayload,
    });

    for (const e of extracted) {
      const buf = await readFile(e.localPath);
      const ui = await classifyUiFrame(buf);
      const scoredRow = scored.find((s) => s.id === e.frameRowId);
      const fc = scoredRow && scoredRow.faceQuality >= 0.3 ? 1 : 0;
      const disp = await scoreFrameForDisplay({ imageBuffer: buf, faceCount: fc });
      const disqualified = Boolean(ui.isUiFrame) || Boolean(scoredRow?.disqualified);
      const scenic = disp.sharpness * (1 - Math.min(ui.uiScore, 1));
      await prisma.videoFrame.update({
        where: { id: e.frameRowId },
        data: {
          faceDetected: fc >= 1,
          faceCount: fc,
          expressionQuality: scoredRow?.faceQuality ?? null,
          isUiFrame: ui.isUiFrame,
          disqualified,
          disqualifyReason: ui.isUiFrame ? "ui_frame" : scoredRow?.disqualified ? "quality" : null,
          lightingScore: scoredRow?.lighting ?? null,
          compositeScore: disp.compositeScore,
          scenicScore: scenic,
        },
      });
      if (scoredRow && ui.isUiFrame) {
        scoredRow.disqualified = true;
        scoredRow.reasons.push("ui_frame");
      }
    }

    const eligible = scored.filter((s) => !s.disqualified).sort((a, b) => b.finalScore - a.finalScore);
    const picked = (eligible.length > 0 ? eligible : scored.sort((a, b) => b.finalScore - a.finalScore)).slice(0, 5);
    const primary = picked[0];
    const secondary = picked[1] ?? picked[0];
    if (!primary || !secondary) {
      throw new Error("Unable to select candidate assets for brief generation");
    }

    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId: sourceJobId,
          outputType: "thumbnail_frame_scores",
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId: sourceJobId,
        outputType: "thumbnail_frame_scores",
        platform: PLATFORM_JOB_LEVEL,
        payload: {
          thumbnailJobId,
          scored: scored.map((s) => ({
            kind: s.kind,
            id: s.id,
            timestampMs: s.timestampMs,
            source: s.source,
            scores: {
              faceQuality: s.faceQuality,
              sharpness: s.sharpnessNorm,
              lighting: s.lighting,
              composition: s.composition,
              audioEnergy: s.audioEnergy,
              finalScore: s.finalScore,
            },
            disqualified: s.disqualified,
            reasons: s.reasons,
          })),
          top5: picked.map((p) => p.id),
        },
      },
      update: {
        payload: {
          thumbnailJobId,
          scored: scored.map((s) => ({
            kind: s.kind,
            id: s.id,
            timestampMs: s.timestampMs,
            source: s.source,
            scores: {
              faceQuality: s.faceQuality,
              sharpness: s.sharpnessNorm,
              lighting: s.lighting,
              composition: s.composition,
              audioEnergy: s.audioEnergy,
              finalScore: s.finalScore,
            },
            disqualified: s.disqualified,
            reasons: s.reasons,
          })),
          top5: picked.map((p) => p.id),
        },
      },
    });

    await setJobStatus({
      thumbnailJobId,
      status: "generating_brief",
      progress: 55,
      estimatedSecondsRemaining: 18,
    });

    const tasteModel = await prisma.creatorTasteModel.findUnique({ where: { userId: job.userId } });
    const mappedTasteModel = tasteModel ? mapCreatorTasteModelToContract(tasteModel) : null;
    const videoContentContext = await loadVideoContentContext(project.id);
    const topicTagsHeuristic = Array.from(
      new Set(
        [project.title ?? "", ...(chaptersPayload?.chapters ?? []).map((c) => c.title ?? "")]
          .join(" ")
          .toLowerCase()
          .split(/[^a-z0-9]+/g)
          .filter((w) => w.length >= 4)
          .slice(0, 12)
      )
    );
    const topicTags = videoContentContext.topicTags.length > 0 ? videoContentContext.topicTags : topicTagsHeuristic;
    const brief = ThumbnailBriefSchema.parse(
      {
        ...(await generateThumbnailBrief({
          title: project.title,
          topicTags,
          chapterTitles: (chaptersPayload?.chapters ?? []).map((c) => c.title ?? "").filter(Boolean),
          moments: (momentsPayload?.moments ?? []).map((m) => ({ label: m.label, reason: m.reason })),
          topFrameIds: picked.filter((p) => p.kind === "frame").map((p) => p.id),
          photoIds: picked.filter((p) => p.kind === "photo").map((p) => p.id),
          tasteModel: mappedTasteModel,
          videoContentContext,
        })),
        topic_tags: topicTags,
        use_uploaded_photo: picked.some((p) => p.kind === "photo"),
        photo_id: picked.find((p) => p.kind === "photo")?.id,
      }
    );
    const primaryFrameId = primary.kind === "frame" ? primary.id : brief.primary_frame_id ?? null;
    const secondaryFrameId = secondary.kind === "frame" ? secondary.id : brief.secondary_frame_id ?? primaryFrameId;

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
        fontFamily: brief.font_family ?? null,
        fontWeight: brief.font_weight ?? null,
        topicTags: brief.topic_tags ?? [],
        useUploadedPhoto: brief.use_uploaded_photo ?? false,
        photoId: brief.photo_id ?? null,
        sourceProjectId: project.id,
        primaryFrameId,
        secondaryFrameId,
        generationJobId: thumbnailJobId,
      },
    });

    // Link the extracted evidence frames to this brief so we can efficiently
    // query "top-scored frames per brief" and reconstruct evidence later.
    const selectedFrameIds = picked.filter((p) => p.kind === "frame").map((p) => p.id);
    await prisma.videoFrame.updateMany({
      where: {
        id: { in: selectedFrameIds },
      },
      data: { briefId: createdBrief.id },
    });
    const selectedPhotoIds = picked.filter((p) => p.kind === "photo").map((p) => p.id);
    if (selectedPhotoIds.length > 0) {
      await prisma.videoPhoto.updateMany({
        where: { id: { in: selectedPhotoIds } },
        data: { briefId: createdBrief.id },
      });
    }

    const confidence = mappedTasteModel?.archetype_confidence ?? 0;
    const roleMap = confidenceRoles(confidence);
    await prisma.jobOutput.upsert({
      where: {
        jobId_outputType_platform: {
          jobId: sourceJobId,
          outputType: "thumbnail_variant_strategy",
          platform: PLATFORM_JOB_LEVEL,
        },
      },
      create: {
        jobId: sourceJobId,
        outputType: "thumbnail_variant_strategy",
        platform: PLATFORM_JOB_LEVEL,
        payload: { thumbnailJobId, confidence, roleMap },
      },
      update: { payload: { thumbnailJobId, confidence, roleMap } },
    });

    const variants = await Promise.all(
      defaultVariantOrder().map((variantType) =>
        prisma.thumbnailVariant.create({
          data: {
            userId: job.userId,
            briefId: createdBrief.id,
            variantType,
            sourceFrameId:
              roleMap[variantType] === "experimental"
                ? (secondaryFrameId ?? primaryFrameId)
                : primaryFrameId,
            backgroundTreatment:
              roleMap[variantType] === "contrast"
                ? "solid"
                : roleMap[variantType] === "experimental"
                  ? "blur"
                  : null,
            renderTextColour:
              roleMap[variantType] === "contrast"
                ? "black"
                : roleMap[variantType] === "experimental"
                  ? "white"
                  : null,
            textSizeRatioOverride:
              roleMap[variantType] === "contrast"
                ? clamp01((brief.text_size_ratio ?? 0.6) + 0.2)
                : roleMap[variantType] === "experimental"
                  ? clamp01((brief.text_size_ratio ?? 0.6) - 0.15)
                  : brief.text_size_ratio ?? null,
            fontWeightOverride:
              roleMap[variantType] === "on_brand"
                ? brief.font_weight ?? null
                : roleMap[variantType] === "contrast"
                  ? "black"
                  : "regular",
            headlineTextOverride: null,
            subTextOverride: null,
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

    // Composing still uses a deterministic single source image.
    const primaryAsset = picked.find((p) => p.kind === "frame") ?? picked[0];
    if (!primaryAsset) throw new Error("No primary asset available for rendering");
    const primaryFrameLocalPath = primaryAsset.localPath;

    // Default: deterministic Track C on. Set THUMBNAIL_TRACKC_ENABLED=false to use legacy Sharp renderer.
    const trackCFlag = process.env.THUMBNAIL_TRACKC_ENABLED?.trim().toLowerCase();
    const trackCLegacy =
      trackCFlag === "false" || trackCFlag === "0" || trackCFlag === "no" || trackCFlag === "off";
    const trackCEnabled = !trackCLegacy;
    for (const variant of variants) {
      const headlineForVariant = variant.headlineTextOverride ?? brief.headline_text;
      const subTextForVariant = variant.subTextOverride ?? brief.sub_text;
      if (!trackCEnabled) {
        const legacy = await renderThumbnailVariantImage({
          sourceImagePath: primaryFrameLocalPath,
          headlineText: headlineForVariant,
          subText: subTextForVariant ?? undefined,
          variantType: variant.variantType as ThumbnailVariantType,
          backgroundTreatmentOverride:
            variant.backgroundTreatment === "solid" || variant.backgroundTreatment === "blur"
              ? variant.backgroundTreatment
              : undefined,
          textSizeRatioOverride: variant.textSizeRatioOverride ?? undefined,
          fontFamilyOverride: brief.font_family ?? undefined,
          fontWeightOverride: variant.fontWeightOverride ?? brief.font_weight ?? undefined,
          renderTextColourOverride:
            variant.renderTextColour === "white" || variant.renderTextColour === "black"
              ? variant.renderTextColour
              : undefined,
          colourTemperatureOverride: (brief.colour_temperature as "warm" | "neutral" | "cool" | undefined) ?? undefined,
          contrastLevelOverride: (brief.contrast_level as "low" | "medium" | "high" | undefined) ?? undefined,
        });
        const youtubeKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_youtube.png`;
        const instagramKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_instagram.png`;
        const linkedinKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_linkedin.png`;
        const instagramBuffer = await sharp(legacy.buffer)
          .resize(1080, 1080, { fit: "contain", position: "center", background: { r: 0, g: 0, b: 0, alpha: 1 } })
          .png()
          .toBuffer();
        const linkedinBuffer = await sharp(legacy.buffer)
          .resize(1200, 628, { fit: "contain", position: "center", background: { r: 0, g: 0, b: 0, alpha: 1 } })
          .png()
          .toBuffer();

        await uploadBuffer({ key: youtubeKey, body: legacy.buffer, contentType: "image/png" });
        await uploadBuffer({ key: instagramKey, body: instagramBuffer, contentType: "image/png" });
        await uploadBuffer({ key: linkedinKey, body: linkedinBuffer, contentType: "image/png" });

        await prisma.thumbnailVariantRender.upsert({
          where: { variantId_format: { variantId: variant.id, format: "youtube" } },
          create: { variantId: variant.id, format: "youtube", width: 1280, height: 720, storageKey: youtubeKey },
          update: { storageKey: youtubeKey, width: 1280, height: 720 },
        });
        await prisma.thumbnailVariantRender.upsert({
          where: { variantId_format: { variantId: variant.id, format: "instagram" } },
          create: { variantId: variant.id, format: "instagram", width: 1080, height: 1080, storageKey: instagramKey },
          update: { storageKey: instagramKey, width: 1080, height: 1080 },
        });
        await prisma.thumbnailVariantRender.upsert({
          where: { variantId_format: { variantId: variant.id, format: "linkedin" } },
          create: { variantId: variant.id, format: "linkedin", width: 1200, height: 628, storageKey: linkedinKey },
          update: { storageKey: linkedinKey, width: 1200, height: 628 },
        });

        await prisma.thumbnailVariant.update({
          where: { id: variant.id },
          data: {
            imageStorageKey: youtubeKey,
            imageContrastRatio: legacy.contrastRatioUsed,
            renderTextColour: legacy.renderTextColour,
            backgroundTreatment: legacy.backgroundTreatment,
            extensionUsed: legacy.extensionUsed,
          },
        });
        continue;
      }

      const composed = await composeTrackCVariant({
        variantType: variant.variantType as ThumbnailVariantType,
        sourceImagePath: primaryFrameLocalPath,
        headlineText: headlineForVariant,
        subText: subTextForVariant ?? undefined,
        archetype: brief.archetype,
        colourTemperature: (brief.colour_temperature as "warm" | "neutral" | "cool" | undefined) ?? undefined,
        contrastLevel: (brief.contrast_level as "low" | "medium" | "high" | undefined) ?? undefined,
        fontFamily: brief.font_family ?? undefined,
        fontWeight: variant.fontWeightOverride ?? brief.font_weight ?? undefined,
        textSizeRatio: variant.textSizeRatioOverride ?? brief.text_size_ratio ?? undefined,
        backgroundTreatment:
          variant.backgroundTreatment === "solid" || variant.backgroundTreatment === "blur"
            ? variant.backgroundTreatment
            : undefined,
        renderTextColour:
          variant.renderTextColour === "white" || variant.renderTextColour === "black"
            ? variant.renderTextColour
            : undefined,
        sourceFrameId: variant.sourceFrameId,
      });

      const youtubeKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_youtube.png`;
      const instagramKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_instagram.png`;
      const linkedinKey = `creator/${job.userId}/video/${project.id}/thumb_phase3/${createdBrief.id}/variant_${variant.variantType}_linkedin.png`;

      await uploadBuffer({ key: youtubeKey, body: composed.outputs.youtube, contentType: "image/png" });
      await uploadBuffer({ key: instagramKey, body: composed.outputs.instagram, contentType: "image/png" });
      await uploadBuffer({ key: linkedinKey, body: composed.outputs.linkedin, contentType: "image/png" });

      await prisma.thumbnailVariantRender.upsert({
        where: { variantId_format: { variantId: variant.id, format: "youtube" } },
        create: { variantId: variant.id, format: "youtube", width: 1280, height: 720, storageKey: youtubeKey },
        update: { storageKey: youtubeKey, width: 1280, height: 720 },
      });
      await prisma.thumbnailVariantRender.upsert({
        where: { variantId_format: { variantId: variant.id, format: "instagram" } },
        create: { variantId: variant.id, format: "instagram", width: 1080, height: 1080, storageKey: instagramKey },
        update: { storageKey: instagramKey, width: 1080, height: 1080 },
      });
      await prisma.thumbnailVariantRender.upsert({
        where: { variantId_format: { variantId: variant.id, format: "linkedin" } },
        create: { variantId: variant.id, format: "linkedin", width: 1200, height: 628, storageKey: linkedinKey },
        update: { storageKey: linkedinKey, width: 1200, height: 628 },
      });

      await prisma.thumbnailVariant.update({
        where: { id: variant.id },
        data: {
          imageStorageKey: youtubeKey,
          imageContrastRatio: composed.contrastRatio,
          renderTextColour: composed.renderTextColour,
          backgroundTreatment: composed.backgroundTreatment,
          templateId: composed.templateId,
          templateVersion: composed.templateVersion,
          lutId: composed.lutId,
          lutIntensity: composed.lutIntensity,
          manifestHash: composed.manifestHash,
          renderMetadata: composed.manifest as unknown as object,
          extensionUsed: composed.extensionUsed,
          extensionQuality: composed.extensionQuality,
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

    logThumbnailObs("thumbnail_job_complete", {
      thumbnailJobId,
      userId: job.userId,
      projectId: job.projectId ?? "",
      briefId: createdBrief.id,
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
    logThumbnailObs("thumbnail_job_failed", {
      thumbnailJobId,
      userId: job.userId,
      projectId: job.projectId ?? "",
      error: message.slice(0, 500),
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

