import { randomInt } from "crypto";

import { prisma } from "@/lib/db";
import { jobsQueue, JOB_NAME_THUMBNAIL_GENERATE, redisHostForLog } from "@/lib/queue";
import { ThumbnailBriefSchema } from "@/lib/thumbnail/contracts/ThumbnailBrief";
import {
  THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION,
  type ForegroundAsset,
} from "@/lib/thumbnail/contracts/ThumbnailBriefHybrid";
import { mapCreatorTasteModelToContract } from "@/lib/thumbnail/serialize/mapCreatorTasteModelToContract";
import { generateThumbnailBrief } from "@/lib/thumbnail/trackb/strategy-generator";
import { loadVideoContentContext, snapshotContentContext } from "@/lib/thumbnail/trackb/video-content-context";
import { defaultVariantSpecs } from "@/lib/thumbnail/hybrid/variants/default-variant-specs";

export interface HybridGenerateBody {
  foreground_assets: Array<{
    asset_id: string;
    asset_type: "frame" | "photo";
    role: "primary_subject" | "secondary_subject" | "product";
  }>;
  background_source_id?: string | null;
}

async function resolveForegroundAssets(options: {
  userId: string;
  projectId: string;
  items: HybridGenerateBody["foreground_assets"];
}): Promise<ForegroundAsset[]> {
  const out: ForegroundAsset[] = [];
  for (const item of options.items) {
    if (item.asset_type === "frame") {
      const f = await prisma.videoFrame.findFirst({
        where: { id: item.asset_id, userId: options.userId },
      });
      if (!f || !f.storagePath.includes(`/video/${options.projectId}/`)) {
        throw new Error("INVALID_FOREGROUND_ASSET");
      }
      out.push({
        asset_id: f.id,
        asset_type: "frame",
        storage_path: f.storagePath,
        role: item.role,
        face_detected: f.faceDetected ?? false,
      });
    } else {
      const p = await prisma.videoPhoto.findFirst({
        where: { id: item.asset_id, userId: options.userId },
      });
      if (!p || (p.projectId != null && p.projectId !== options.projectId)) {
        throw new Error("INVALID_FOREGROUND_ASSET");
      }
      out.push({
        asset_id: p.id,
        asset_type: "photo",
        storage_path: p.storagePath,
        role: item.role,
        face_detected: p.faceDetected ?? false,
      });
    }
  }
  return out;
}

/**
 * Creates ThumbnailGenerationJob + hybrid ThumbnailBrief + four variants, enqueues worker.
 */
export async function createHybridThumbnailJob(options: {
  userId: string;
  projectId: string;
  projectTitle: string | null;
  body: HybridGenerateBody;
}): Promise<{ jobId: string; estimatedSeconds: number }> {
  const { userId, projectId, projectTitle, body } = options;

  if (!body.foreground_assets?.length) {
    throw new Error("MISSING_FOREGROUND");
  }

  const foregroundAssets = await resolveForegroundAssets({
    userId,
    projectId,
    items: body.foreground_assets,
  });

  if (body.background_source_id) {
    const bgId = body.background_source_id;
    const frameOk = await prisma.videoFrame.findFirst({
      where: { id: bgId, userId, storagePath: { contains: `/video/${projectId}/` } },
    });
    const photoOk = await prisma.videoPhoto.findFirst({
      where: {
        id: bgId,
        userId,
        OR: [{ projectId }, { projectId: null }],
      },
    });
    if (!frameOk && !photoOk) throw new Error("INVALID_BACKGROUND_SOURCE");
  }

  const tasteModel = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  const mappedTaste = tasteModel ? mapCreatorTasteModelToContract(tasteModel) : null;
  const videoContentContext = await loadVideoContentContext(projectId);

  const briefCore = await generateThumbnailBrief({
    title: projectTitle,
    topicTags: videoContentContext.topicTags,
    chapterTitles: [],
    moments: [],
    topFrameIds: foregroundAssets.filter((f) => f.asset_type === "frame").map((f) => f.asset_id),
    photoIds: foregroundAssets.filter((f) => f.asset_type === "photo").map((f) => f.asset_id),
    tasteModel: mappedTaste,
    videoContentContext,
  });

  const parsed = ThumbnailBriefSchema.parse(briefCore);

  if (parsed.archetype === "split_panel" && foregroundAssets.length < 2) {
    const err = new Error("SPLIT_PANEL_REQUIRES_TWO");
    (err as Error & { code?: string }).code = "split_panel_requires_two_subjects";
    throw err;
  }

  const variantSpecs = defaultVariantSpecs();

  const thumbnailJob = await prisma.thumbnailGenerationJob.create({
    data: {
      userId,
      projectId,
      status: "queued",
      progress: 0,
      error: null,
      hybridPipelineVersion: "hybrid-v1",
    },
  });

  const dominantPaletteSnapshot =
    tasteModel?.dominantPalette?.length ? [...tasteModel.dominantPalette] : [];

  const briefRow = await prisma.thumbnailBrief.create({
    data: {
      userId,
      schemaVersion: THUMBNAIL_BRIEF_HYBRID_SCHEMA_VERSION,
      headlineText: parsed.headline_text,
      subText: parsed.sub_text ?? null,
      emotionTarget: parsed.emotion_target,
      archetype: parsed.archetype,
      faceProminence: parsed.face_prominence ?? null,
      textSizeRatio: parsed.text_size_ratio ?? null,
      colourTemperature: parsed.colour_temperature ?? null,
      contrastLevel: parsed.contrast_level ?? null,
      fontFamily: parsed.font_family ?? null,
      fontWeight: parsed.font_weight ?? null,
      topicTags: parsed.topic_tags ?? [],
      useUploadedPhoto: false,
      sourceProjectId: projectId,
      generationJobId: thumbnailJob.id,
      foregroundAssets: foregroundAssets as unknown as object,
      backgroundSourceId: body.background_source_id ?? null,
      variantSpecs: variantSpecs as unknown as object,
      contentContextSnapshot: snapshotContentContext(videoContentContext) as object,
      dominantPaletteSnapshot,
    },
  });

  const variantTypes = ["safe", "bold", "curiosity_gap", "minimal"] as const;
  const variantIds: string[] = [];
  for (const vt of variantTypes) {
    const fluxSeed = randomInt(1, 2 ** 31 - 1);
    const spec = variantSpecs.find((s) => s.variant_type === vt)!;
    const v = await prisma.thumbnailVariant.create({
      data: {
        userId,
        briefId: briefRow.id,
        variantType: vt,
        sourceFrameId: foregroundAssets.find((a) => a.asset_type === "frame")?.asset_id ?? null,
        fluxSeed,
        textTemplateId: spec.text_template_id,
      },
    });
    variantIds.push(v.id);
  }

  await prisma.thumbnailGenerationJob.update({
    where: { id: thumbnailJob.id },
    data: { briefId: briefRow.id, variantIds },
  });

  if (!jobsQueue) {
    throw new Error("QUEUE_UNAVAILABLE");
  }
  await jobsQueue.add(JOB_NAME_THUMBNAIL_GENERATE, { thumbnailJobId: thumbnailJob.id }, { jobId: thumbnailJob.id });
  console.log(`[hybrid] Enqueued job ${thumbnailJob.id}. Redis: ${redisHostForLog()}`);

  return { jobId: thumbnailJob.id, estimatedSeconds: 180 };
}
