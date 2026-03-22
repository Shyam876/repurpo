/**
 * End-to-end DB validation for Track A (taste/scrape), artifact pipeline (Tier A+B),
 * Track B/C thumbnails (Phases 1–3), Phase 4 integration gate (§7.4 + multi-format renders),
 * and Phase 5 DB smoke (regenerate caps, failed-attempt limits, selection/abandon, taste parameters).
 *
 * @see docs/TESTING_full_stack_checklist.md
 *
 * Usage:
 *   npm run db:validate-e2e -- <userId> <projectId> [projectId…]
 *   npx ts-node --project tsconfig.worker.json -r dotenv/config scripts/validate-e2e-data.ts <userId> <projectId> [projectId…]
 *
 * Optional flags (before positional args):
 *   --phase4-only   Only run user lookup + Phase 4 gate per project (faster smoke for §7.4 / multi-format).
 *   --phase5-only   User lookup + Phase 4 gate + Phase 5 gate per project (skips Track A / heavy dumps).
 *                   Implies Phase 4; do not combine with --phase4-only (phase5-only wins).
 *
 * Optional: NODE_ENV=production to silence Prisma query logs from lib/db.ts
 */
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

import { prisma } from "../lib/db";

function section(title: string) {
  console.log(`\n${"─".repeat(64)}\n${title}\n${"─".repeat(64)}`);
}

function sub(label: string, value: unknown) {
  const v = value === undefined || value === null ? "—" : String(value);
  console.log(`  ${label}: ${v}`);
}

async function validateUserTrackA(userId: string) {
  section("TRACK A — YouTube / channel scrape / taste (Phase 1)");

  const conn = await prisma.creatorYoutubeConnection.findUnique({ where: { userId } });
  if (!conn) {
    console.log("  ⚠ CreatorYoutubeConnection: none");
  } else {
    console.log("  ✓ CreatorYoutubeConnection");
    sub("id", conn.id);
    sub("youtubeChannelId", conn.youtubeChannelId ?? "—");
    sub("tokenStatus", conn.tokenStatus);
    sub("lastScrapedAt", conn.lastScrapedAt?.toISOString() ?? "—");
    sub("scope", conn.scope ? `${conn.scope.slice(0, 80)}…` : "—");
  }

  const scrapeTotal = await prisma.channelScrapeJob.count({ where: { userId } });
  const scrapes = await prisma.channelScrapeJob.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 15,
    select: {
      id: true,
      status: true,
      forceRefresh: true,
      progress: true,
      youtubeChannelId: true,
      error: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
    },
  });
  console.log(`\n  ChannelScrapeJob: ${scrapeTotal} total (showing last ${scrapes.length})`);
  for (const s of scrapes) {
    const err = s.error ? ` err=${s.error.slice(0, 60)}` : "";
    console.log(
      `    ${s.status} ${s.id.slice(0, 12)}… forceRefresh=${s.forceRefresh} progress=${s.progress ?? "—"}${err}`
    );
  }

  const taste = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!taste) {
    console.log("\n  ⚠ CreatorTasteModel: missing");
  } else {
    console.log("\n  ✓ CreatorTasteModel");
    sub("id", taste.id);
    sub("schemaVersion", taste.schemaVersion);
    sub("archetype", taste.archetype);
    sub("archetypeConfidence", taste.archetypeConfidence);
    sub("archetypeLocked", taste.archetypeLocked);
    sub("sampleCount", taste.sampleCount);
    sub("source", taste.source ?? "—");
    sub("dominantPalette", taste.dominantPalette?.length ? taste.dominantPalette.join(", ") : "—");
    sub("faceProminence", taste.faceProminence ?? "—");
    sub("textSizeRatio", taste.textSizeRatio ?? "—");
  }

  const histCount = await prisma.creatorTasteModelUpdateHistory.count({ where: { userId } });
  const hist = await prisma.creatorTasteModelUpdateHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { id: true, source: true, reason: true, createdAt: true },
  });
  console.log(`\n  CreatorTasteModelUpdateHistory: ${histCount} rows (last ${hist.length})`);
  for (const h of hist) {
    console.log(`    ${h.createdAt.toISOString()} ${h.source ?? "—"} ${h.reason?.slice(0, 40) ?? ""}`);
  }

  const refThumbTotal = await prisma.creatorReferenceThumbnail.count({ where: { userId } });
  const refByStatus = await prisma.creatorReferenceThumbnail.groupBy({
    by: ["analysisStatus"],
    where: { userId },
    _count: { id: true },
  });
  console.log(`\n  CreatorReferenceThumbnail: ${refThumbTotal} rows`);
  for (const g of refByStatus.sort((a, b) => String(a.analysisStatus).localeCompare(String(b.analysisStatus)))) {
    console.log(`    analysisStatus=${g.analysisStatus ?? "null"}: ${g._count.id}`);
  }

  const styleCount = await prisma.creatorThumbnailStyleAnalysis.count({ where: { userId } });
  console.log(`\n  CreatorThumbnailStyleAnalysis: ${styleCount} rows`);

  const refSample = await prisma.creatorReferenceThumbnail.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: {
      id: true,
      videoId: true,
      thumbnailSource: true,
      analysisStatus: true,
      storageKey: true,
      hasCustomThumbnail: true,
    },
  });
  console.log(`\n  CreatorReferenceThumbnail (sample last ${refSample.length}):`);
  for (const r of refSample) {
    const sk = r.storageKey ? "✓ S3" : "⚠ no key";
    console.log(
      `    ${r.videoId} ${sk} ${r.thumbnailSource} analysis=${r.analysisStatus ?? "—"} custom=${r.hasCustomThumbnail}`
    );
  }

  const styleSample = await prisma.creatorThumbnailStyleAnalysis.findMany({
    where: { userId },
    orderBy: { analyzedAt: "desc" },
    take: 8,
    select: {
      videoId: true,
      analysisSchemaVersion: true,
      archetype: true,
      emotion: true,
      analyzedAt: true,
    },
  });
  console.log(`\n  CreatorThumbnailStyleAnalysis (sample last ${styleSample.length}):`);
  for (const s of styleSample) {
    console.log(`    ${s.videoId} ${s.archetype} ${s.emotion} (${s.analysisSchemaVersion})`);
  }
}

async function validateUserThumbnailGlobals(userId: string) {
  section("THUMBNAILS — user-wide (Track B/C + learning)");

  const sel = await prisma.thumbnailSelectionEvent.count({ where: { userId } });
  const ab = await prisma.thumbnailSelectionAbandonmentEvent.count({ where: { userId } });
  console.log(`  ThumbnailSelectionEvent: ${sel}`);
  console.log(`  ThumbnailSelectionAbandonmentEvent: ${ab}`);

  const selRows = await prisma.thumbnailSelectionEvent.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 15,
    select: {
      id: true,
      briefId: true,
      variantId: true,
      selectedVariantType: true,
      source: true,
      createdAt: true,
    },
  });
  console.log(`\n  ThumbnailSelectionEvent (last ${selRows.length}):`);
  for (const e of selRows) {
    console.log(
      `    ${e.createdAt.toISOString()} variant=${e.variantId.slice(0, 12)}… type=${e.selectedVariantType} source=${e.source ?? "—"}`
    );
  }

  const abRows = await prisma.thumbnailSelectionAbandonmentEvent.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, briefId: true, archetype: true, source: true, createdAt: true },
  });
  console.log(`\n  ThumbnailSelectionAbandonmentEvent (last ${abRows.length}):`);
  for (const e of abRows) {
    console.log(`    ${e.createdAt.toISOString()} brief=${e.briefId.slice(0, 12)}… archetype=${e.archetype}`);
  }

  const thumbJobTotal = await prisma.thumbnailGenerationJob.count({ where: { userId } });
  const briefTotal = await prisma.thumbnailBrief.count({ where: { userId } });
  const variantTotal = await prisma.thumbnailVariant.count({ where: { userId } });
  const renderTotal = await prisma.thumbnailVariantRender.count({
    where: { variant: { userId } },
  });
  console.log(`\n  ThumbnailGenerationJob (all projects): ${thumbJobTotal}`);
  console.log(`  ThumbnailBrief: ${briefTotal}`);
  console.log(`  ThumbnailVariant: ${variantTotal}`);
  console.log(`  ThumbnailVariantRender: ${renderTotal}`);

  const vf = await prisma.videoFrame.count({ where: { userId } });
  const vp = await prisma.videoPhoto.count({ where: { userId } });
  console.log(`\n  VideoFrame (user): ${vf}`);
  console.log(`  VideoPhoto (user): ${vp}`);
}

async function validateProjectJobsAndArtifact(projectId: string, userId: string) {
  const allJobs = await prisma.job.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      pipelineStep: true,
      stepIndex: true,
      parentJobId: true,
      artifactPipelineRunId: true,
      artifactRootJobId: true,
      errorMessage: true,
      createdAt: true,
      completedAt: true,
    },
  });

  console.log(`\n  Job (all rows for project): ${allJobs.length}`);
  for (const j of allJobs) {
    const role =
      j.pipelineStep != null
        ? `step:${j.pipelineStep}`
        : j.artifactPipelineRunId
          ? "pipeline-child"
          : "process-or-root";
    console.log(
      `    ${j.status.padEnd(10)} ${j.id.slice(0, 12)}… ${role} parent=${j.parentJobId ? j.parentJobId.slice(0, 8) : "—"} artifactRun=${j.artifactPipelineRunId ? j.artifactPipelineRunId.slice(0, 8) : "—"}`
    );
    if (j.errorMessage) console.log(`      err: ${j.errorMessage.slice(0, 120)}`);
  }

  const artifact = await prisma.artifactPipelineRun.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: {
      rootJob: {
        select: {
          id: true,
          status: true,
          pipelineStep: true,
          parentJobId: true,
        },
      },
      stepJobs: {
        orderBy: [{ stepIndex: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          status: true,
          pipelineStep: true,
          stepIndex: true,
          errorMessage: true,
        },
      },
    },
  });

  if (!artifact) {
    console.log("\n  ⚠ ArtifactPipelineRun: none");
    return { artifact: null as null };
  }

  console.log("\n  ✓ ArtifactPipelineRun");
  sub("id", artifact.id);
  sub("status", artifact.status);
  sub("currentStep", artifact.currentStep ?? "—");
  sub("error", artifact.error ? artifact.error.slice(0, 200) : "—");
  sub("rootJobId", artifact.rootJobId);
  sub("rootJob.status", artifact.rootJob.status);

  console.log(`\n  Step jobs (${artifact.stepJobs.length}):`);
  for (const sj of artifact.stepJobs) {
    console.log(
      `    ${sj.status} idx=${sj.stepIndex} ${sj.pipelineStep ?? "—"} ${sj.id.slice(0, 12)}…${sj.errorMessage ? ` err=${sj.errorMessage.slice(0, 60)}` : ""}`
    );
  }

  const rootOutputs = await prisma.jobOutput.findMany({
    where: { jobId: artifact.rootJobId },
    select: { id: true, outputType: true, platform: true },
  });
  const byType = new Map<string, number>();
  for (const o of rootOutputs) {
    byType.set(o.outputType, (byType.get(o.outputType) ?? 0) + 1);
  }
  console.log(`\n  JobOutput on artifact root job (${rootOutputs.length} rows):`);
  for (const [t, c] of Array.from(byType.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`    ${t}: ${c}`);
  }

  for (const sj of artifact.stepJobs) {
    const stepOutCount = await prisma.jobOutput.count({ where: { jobId: sj.id } });
    if (stepOutCount > 0) {
      console.log(`\n  JobOutput on step job ${sj.pipelineStep} (${sj.id.slice(0, 10)}…): ${stepOutCount} rows`);
    }
  }

  return { artifact };
}

async function validateThumbnailJobDeep(jobId: string, userId: string) {
  const job = await prisma.thumbnailGenerationJob.findFirst({
    where: { id: jobId, userId },
    include: {
      generationBriefs: {
        include: {
          variants: {
            include: { renders: true },
            orderBy: { variantType: "asc" },
          },
          videoFrames: { select: { id: true, source: true, timestampMs: true, storagePath: true } },
          videoPhotos: { select: { id: true, source: true, storagePath: true, score: true } },
        },
      },
    },
  });

  if (!job) return;

  console.log(`\n    ─ ThumbnailGenerationJob ${job.id}`);
  sub("      status", job.status);
  sub("      progress", job.progress ?? "—");
  sub("      briefId (legacy field)", job.briefId ?? "—");
  sub("      variantIds snapshot", job.variantIds?.length ? `${job.variantIds.length} ids` : "—");
  sub("      error", job.error ? job.error.slice(0, 120) : "—");

  const briefs = job.generationBriefs.length ? job.generationBriefs : [];
  if (job.briefId && !briefs.some((b) => b.id === job.briefId)) {
    const b = await prisma.thumbnailBrief.findUnique({
      where: { id: job.briefId },
      include: {
        variants: { include: { renders: true }, orderBy: { variantType: "asc" } },
        videoFrames: { select: { id: true, source: true, timestampMs: true, storagePath: true } },
        videoPhotos: { select: { id: true, source: true, storagePath: true, score: true } },
      },
    });
    if (b) {
      briefs.push(b);
      console.log("      (included brief from job.briefId)");
    }
  }

  if (briefs.length === 0) {
    console.log("      ⚠ No ThumbnailBrief linked (generationBriefs empty)");
    return;
  }

  for (const brief of briefs) {
    console.log(`\n      ThumbnailBrief ${brief.id}`);
    sub("        schemaVersion", brief.schemaVersion);
    sub("        headlineText", brief.headlineText.slice(0, 80));
    sub("        archetype", brief.archetype);
    sub("        emotionTarget", brief.emotionTarget);
    sub("        useUploadedPhoto", brief.useUploadedPhoto);
    sub("        photoId", brief.photoId ?? "—");
    sub("        sourceProjectId", brief.sourceProjectId ?? "—");
    sub("        primaryFrameId", brief.primaryFrameId ?? "—");
    sub("        secondaryFrameId", brief.secondaryFrameId ?? "—");
    sub("        generationJobId", brief.generationJobId ?? "—");

    const vCount = brief.variants.length;
    const withImage = brief.variants.filter((v) => Boolean(v.imageStorageKey)).length;
    console.log(`        ThumbnailVariant: ${vCount} (${withImage} with imageStorageKey)`);
    for (const v of brief.variants) {
      const rk = v.imageStorageKey ? "✓ key" : "⚠ no key";
      const ext = v.extensionUsed ? ` extension=${v.extensionQuality ?? "?"}` : "";
      console.log(
        `          ${v.variantType} ${rk} sourceFrame=${v.sourceFrameId ? v.sourceFrameId.slice(0, 10) + "…" : "—"}${ext}`
      );
      for (const r of v.renders) {
        const sk = r.storageKey ? "✓" : "⚠";
        console.log(`            render ${sk} ${r.format} ${r.width}x${r.height}`);
      }
    }

    if (brief.videoFrames.length) {
      console.log(`        VideoFrame on brief: ${brief.videoFrames.length}`);
    }
    if (brief.videoPhotos.length) {
      console.log(`        VideoPhoto on brief: ${brief.videoPhotos.length}`);
    }
  }
}

async function validateProjectFramesAndPhotos(projectId: string, userId: string) {
  const thumbJobs = await prisma.thumbnailGenerationJob.findMany({
    where: { projectId },
    select: { id: true },
  });
  const jobIds = thumbJobs.map((j) => j.id);

  const briefs = await prisma.thumbnailBrief.findMany({
    where: { generationJobId: { in: jobIds } },
    select: { id: true },
  });
  const briefIds = briefs.map((b) => b.id);

  const orFrame: Array<{ userId: string; source?: { startsWith: string }; briefId?: { in: string[] } }> = [];
  if (briefIds.length > 0) {
    orFrame.push({ userId, briefId: { in: briefIds } });
  }
  for (const jid of jobIds) {
    orFrame.push({ userId, source: { startsWith: `trackb:${jid}:` } });
  }

  const frames =
    orFrame.length === 0
      ? []
      : await prisma.videoFrame.findMany({
          where: { OR: orFrame },
          select: { id: true, source: true, briefId: true, timestampMs: true, sharpnessScore: true },
        });

  const byPrefix = new Map<string, number>();
  for (const f of frames) {
    const prefix = f.source.split(":")[0] ?? f.source;
    byPrefix.set(prefix, (byPrefix.get(prefix) ?? 0) + 1);
  }
  console.log(`\n  VideoFrame (project-linked): ${frames.length} total`);
  for (const [p, n] of Array.from(byPrefix.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`    source prefix "${p}…": ${n}`);
  }

  const photosUploaded = await prisma.videoPhoto.findMany({
    where: { userId, source: `uploaded_photo:${projectId}` },
    select: { id: true, storagePath: true, briefId: true, score: true, faceDetected: true, qualityWarning: true },
  });
  const photosStartsWith = await prisma.videoPhoto.findMany({
    where: { userId, source: { startsWith: `uploaded_photo:${projectId}` } },
    select: { id: true, source: true },
  });
  console.log(`\n  VideoPhoto source=\`uploaded_photo:${projectId.slice(0, 8)}…\`: ${photosUploaded.length}`);
  console.log(`  VideoPhoto source startsWith uploaded_photo:${projectId.slice(0, 8)}…: ${photosStartsWith.length}`);
  if (photosStartsWith.length > photosUploaded.length) {
    const extraSources = Array.from(new Set(photosStartsWith.map((p) => p.source)));
    console.log(`    (extra source variants: ${extraSources.join("; ")})`);
  }

  const photosAnyBrief = await prisma.videoPhoto.count({
    where: { userId, briefId: { in: briefIds } },
  });
  console.log(`  VideoPhoto linked to project briefs (briefId in generation jobs): ${photosAnyBrief}`);

  const photosUserProject = await prisma.videoPhoto.count({
    where: {
      userId,
      OR: [{ source: { contains: projectId } }, { brief: { sourceProjectId: projectId } }],
    },
  });
  console.log(`  VideoPhoto (user + contains projectId OR brief.sourceProjectId): ${photosUserProject}`);
}

/**
 * Heuristic summary: "generate v1 from video" (Track B/C) vs "reference uploads"
 * (VideoPhoto + brief flags). Not mutually exclusive across multiple jobs.
 */
async function printThumbnailFlowDifferentiator(projectId: string, userId: string) {
  section("THUMBNAIL FLOW — generate v1 vs reference photos (heuristic)");

  const thumbJobs = await prisma.thumbnailGenerationJob.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    select: { id: true, status: true, createdAt: true },
  });

  const uploadedExact = await prisma.videoPhoto.count({
    where: { userId, source: `uploaded_photo:${projectId}` },
  });
  const uploadedStartsWith = await prisma.videoPhoto.count({
    where: { userId, source: { startsWith: `uploaded_photo:${projectId}` } },
  });

  const briefs = await prisma.thumbnailBrief.findMany({
    where: {
      userId,
      OR: [
        { sourceProjectId: projectId },
        ...(thumbJobs.length ? [{ generationJobId: { in: thumbJobs.map((j) => j.id) } }] : []),
      ],
    },
    select: {
      id: true,
      generationJobId: true,
      useUploadedPhoto: true,
      photoId: true,
      sourceProjectId: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const jobIds = thumbJobs.map((j) => j.id);
  let trackBTotal = 0;
  for (const jid of jobIds) {
    trackBTotal += await prisma.videoFrame.count({
      where: { userId, source: { startsWith: `trackb:${jid}:` } },
    });
  }

  const artifact = await prisma.artifactPipelineRun.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    select: { rootJobId: true },
  });
  let artifactHasThumbStrategyOutputs = false;
  if (artifact) {
    const types = await prisma.jobOutput.findMany({
      where: { jobId: artifact.rootJobId },
      select: { outputType: true },
    });
    const set = new Set(types.map((t) => t.outputType));
    artifactHasThumbStrategyOutputs =
      set.has("thumbnail_frame_scores") || set.has("thumbnail_variant_strategy");
  }

  console.log("  Signals");
  sub("ThumbnailGenerationJob count", thumbJobs.length);
  sub("VideoPhoto source = uploaded_photo:<projectId>", uploadedExact);
  sub("VideoPhoto source startsWith uploaded_photo:<projectId>", uploadedStartsWith);
  sub("VideoFrame trackb:* (sum across jobs)", trackBTotal);
  sub(
    "Artifact root has thumbnail_frame_scores / thumbnail_variant_strategy",
    artifactHasThumbStrategyOutputs ? "yes" : "no"
  );

  console.log("\n  Per ThumbnailGenerationJob:");
  for (const j of thumbJobs) {
    const tb = await prisma.videoFrame.count({
      where: { userId, source: { startsWith: `trackb:${j.id}:` } },
    });
    const jobBriefs = briefs.filter((b) => b.generationJobId === j.id);
    const usesPhotoInBrief = jobBriefs.some((b) => b.useUploadedPhoto || Boolean(b.photoId));
    console.log(
      `    ${j.id.slice(0, 14)}… status=${j.status} trackB_frames=${tb} brief_refs_photo=${usesPhotoInBrief ? "yes" : "no"} (${jobBriefs.length} brief row(s))`
    );
  }

  if (briefs.length > 0) {
    console.log("\n  ThumbnailBrief (project or job-linked):");
    for (const b of briefs) {
      console.log(
        `    ${b.id.slice(0, 14)}… useUploadedPhoto=${b.useUploadedPhoto} photoId=${b.photoId ?? "—"} genJob=${b.generationJobId?.slice(0, 12) ?? "—"}`
      );
    }
  }

  const briefUsesPhoto = briefs.some((b) => b.useUploadedPhoto || Boolean(b.photoId));
  const hasUploadRows = uploadedStartsWith > 0;

  let inferred: string;
  if (thumbJobs.length === 0) {
    inferred = "no_thumbnail_jobs";
  } else if (hasUploadRows && !briefUsesPhoto) {
    inferred =
      "uploads_in_db_but_not_reflected_in_briefs (presigned PUT may have failed, or job ran before upload)";
  } else {
    const perJobPhoto = thumbJobs.map((j) => {
      const jb = briefs.filter((b) => b.generationJobId === j.id);
      return jb.some((b) => b.useUploadedPhoto || Boolean(b.photoId));
    });
    const anyJobPhoto = perJobPhoto.some(Boolean);
    const anyJobNoPhoto = perJobPhoto.some((x) => !x);

    if (thumbJobs.length >= 2 && anyJobPhoto && anyJobNoPhoto) {
      inferred = "mixed — at least one job is generate-v1-only and at least one uses reference photos";
    } else if (briefUsesPhoto) {
      inferred = "reference_photos_flow (ThumbnailBrief useUploadedPhoto and/or photoId)";
    } else {
      inferred = "generate_v1_from_video (Track B/C; no reference-photo flags on briefs — trackb frames are expected)";
    }
  }

  console.log(`\n  ⇒ Inferred differentiator: ${inferred}`);
  console.log(
    "  Note: “generate v1” still creates trackb: VideoFrames; “reference photos” should show VideoPhoto + brief flags."
  );
}

const EXPECTED_VARIANT_TYPES = ["safe", "bold", "curiosity_gap", "minimal"] as const;

/**
 * Phase 4 exit gate (DB side): latest completed ThumbnailGenerationJob for this project should have
 * a brief with four variants and YouTube + Instagram + LinkedIn renders (Track C multi-format).
 * Mirrors `GET /api/v1/thumbnails/video/{video_id}` / job poll prerequisites.
 */
async function validatePhase4Integration(projectId: string, userId: string) {
  section(`PHASE 4 — Integration gate (§7.4 + multi-format) — ${projectId}`);

  const latestComplete = await prisma.thumbnailGenerationJob.findFirst({
    where: {
      projectId,
      userId,
      status: "complete",
      briefId: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      briefId: true,
      variantIds: true,
      status: true,
      updatedAt: true,
      error: true,
    },
  });

  if (!latestComplete?.briefId) {
    console.log("  ⚠ No completed ThumbnailGenerationJob with briefId for this project.");
    console.log("    Phase 4 API poll (`GET …/thumbnails/job/{id}`) will not return variants until a job completes.");
    return { ok: false as const, reason: "no_complete_job" };
  }

  sub("Latest complete thumbnail job", latestComplete.id);
  sub("updatedAt", latestComplete.updatedAt.toISOString());
  if (latestComplete.error) sub("job.error (should be empty)", latestComplete.error.slice(0, 80));

  const brief = await prisma.thumbnailBrief.findFirst({
    where: { id: latestComplete.briefId, userId },
    include: {
      variants: {
        include: { renders: true },
        orderBy: { variantType: "asc" },
      },
    },
  });

  if (!brief) {
    console.log("  ❌ ThumbnailBrief missing or wrong userId (briefId on job is stale).");
    return { ok: false as const, reason: "brief_missing" };
  }

  sub("ThumbnailBrief", brief.id);
  sub("sourceProjectId", brief.sourceProjectId ?? "—");
  sub("generationJobId", brief.generationJobId ?? "—");

  const types = brief.variants.map((v) => v.variantType);
  const missingTypes = EXPECTED_VARIANT_TYPES.filter((t) => !types.includes(t));
  const extraTypes = types.filter((t) => !EXPECTED_VARIANT_TYPES.includes(t as (typeof EXPECTED_VARIANT_TYPES)[number]));

  console.log(`\n  Variants: ${brief.variants.length} (expected ${EXPECTED_VARIANT_TYPES.length} types)`);
  if (missingTypes.length) console.log(`    ⚠ Missing types: ${missingTypes.join(", ")}`);
  if (extraTypes.length) console.log(`    ⚠ Unexpected types: ${extraTypes.join(", ")}`);

  const vidSnap = latestComplete.variantIds ?? [];
  if (vidSnap.length > 0) {
    const briefIds = new Set(brief.variants.map((v) => v.id));
    const orphanOnJob = vidSnap.filter((id) => !briefIds.has(id));
    const missingFromSnap = brief.variants.filter((v) => !vidSnap.includes(v.id));
    if (orphanOnJob.length) {
      console.log(`    ⚠ job.variantIds references ids not on brief: ${orphanOnJob.length}`);
    }
    if (missingFromSnap.length) {
      console.log(`    ⚠ brief variants not listed in job.variantIds: ${missingFromSnap.length} (builder may fall back)`);
    }
  }

  let allFormatsOk = true;
  for (const v of brief.variants) {
    const byFormat = new Map(v.renders.map((r) => [r.format, r]));
    const y = byFormat.get("youtube");
    const ig = byFormat.get("instagram");
    const li = byFormat.get("linkedin");
    const hasYoutubeAsset = Boolean(y?.storageKey ?? v.imageStorageKey);
    const igOk = Boolean(ig?.storageKey);
    const liOk = Boolean(li?.storageKey);

    const rowOk = hasYoutubeAsset && igOk && liOk;
    if (!rowOk) allFormatsOk = false;

    const mark = rowOk ? "✓" : "⚠";
    console.log(
      `    ${mark} ${v.variantType} youtube=${hasYoutubeAsset ? "asset" : "—"} ig=${igOk ? "ok" : "—"} li=${liOk ? "ok" : "—"} imageKey=${v.imageStorageKey ? "yes" : "—"}`
    );
    if (!hasYoutubeAsset) {
      console.log(`      (preview_url / §7.4 download need youtube render or imageStorageKey)`);
    }
  }

  const selectionForBrief = await prisma.thumbnailSelectionEvent.count({
    where: { userId, briefId: brief.id },
  });
  const selectionForProjectBriefs = await prisma.thumbnailSelectionEvent.count({
    where: {
      userId,
      brief: { sourceProjectId: projectId },
    },
  });
  console.log(
    `\n  ThumbnailSelectionEvent for latest brief only: ${selectionForBrief} (learning loop smoke for current batch)`
  );
  console.log(
    `  ThumbnailSelectionEvent for any brief on this project: ${selectionForProjectBriefs} (after regenerate, selections often stay on an older brief)`
  );

  if (missingTypes.length === 0 && extraTypes.length === 0 && brief.variants.length === 4 && allFormatsOk) {
    console.log("\n  ✓ Phase 4 DB gate: 4 variants × 3 formats + YouTube asset path looks good.");
    return { ok: true as const, reason: "ok" };
  }

  console.log("\n  ⚠ Phase 4 DB gate: incomplete (see warnings above).");
  return {
    ok: false as const,
    reason: !allFormatsOk ? "missing_renders" : "variant_mismatch",
  };
}

const MAX_COMPLETED_THUMB_JOBS_PER_VIDEO = 4;
const MAX_FAILED_THUMB_JOBS_PER_VIDEO_PER_DAY = 5;
const FAILED_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Phase 5 DB smoke: matches `docs/thumbnails/phase5_selection_ui_execution_plan.md` server limits
 * and learning-related rows (selection, abandon, text override, oscillation metadata).
 */
async function validatePhase5Integration(projectId: string, userId: string) {
  section(`PHASE 5 — Selection / regen caps / learning (DB) — ${projectId}`);

  const completed = await prisma.thumbnailGenerationJob.count({
    where: { projectId, userId, status: "complete" },
  });
  const since = new Date(Date.now() - FAILED_WINDOW_MS);
  const failed24h = await prisma.thumbnailGenerationJob.count({
    where: {
      projectId,
      userId,
      status: "failed",
      createdAt: { gte: since },
    },
  });
  const inFlight = await prisma.thumbnailGenerationJob.count({
    where: { projectId, userId, status: { notIn: ["complete", "failed"] } },
  });

  sub("Completed jobs (policy max 4)", `${completed} / ${MAX_COMPLETED_THUMB_JOBS_PER_VIDEO}`);
  sub("Failed jobs last 24h (policy max 5)", `${failed24h} / ${MAX_FAILED_THUMB_JOBS_PER_VIDEO_PER_DAY}`);
  sub("In-flight jobs", inFlight);

  if (completed > MAX_COMPLETED_THUMB_JOBS_PER_VIDEO) {
    console.log("  ❌ Completed job count exceeds 1 initial + 3 regenerates.");
    return { ok: false as const, reason: "completed_cap_exceeded" };
  }
  if (failed24h > MAX_FAILED_THUMB_JOBS_PER_VIDEO_PER_DAY) {
    console.log("  ❌ Failed jobs in 24h exceed FAILED_ATTEMPT_LIMIT policy.");
    return { ok: false as const, reason: "failed_rate_limit" };
  }
  if (inFlight > 1) {
    console.log("  ⚠ More than one in-flight job — unusual; UI should block concurrent generates.");
  }

  const briefs = await prisma.thumbnailBrief.findMany({
    where: { userId, sourceProjectId: projectId },
    select: { id: true },
  });
  const briefIds = briefs.map((b) => b.id);

  const selectionCount =
    briefIds.length === 0
      ? 0
      : await prisma.thumbnailSelectionEvent.count({
          where: { userId, briefId: { in: briefIds } },
        });
  const abandonCount =
    briefIds.length === 0
      ? 0
      : await prisma.thumbnailSelectionAbandonmentEvent.count({
          where: { userId, briefId: { in: briefIds } },
        });

  console.log(`\n  ThumbnailSelectionEvent (this project’s briefs): ${selectionCount}`);
  console.log(`  ThumbnailSelectionAbandonmentEvent (this project’s briefs): ${abandonCount}`);
  if (selectionCount === 0 && briefIds.length > 0) {
    console.log("    (Manual UI: select a variant once to exercise POST …/select + taste update.)");
  }

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (tm) {
    const raw =
      tm.parameters && typeof tm.parameters === "object" && !Array.isArray(tm.parameters)
        ? (tm.parameters as Record<string, unknown>)
        : {};
    sub("taste.parameters.scrape_baseline_archetype", String(raw.scrape_baseline_archetype ?? "—"));
    sub("taste.parameters.learning_paused", raw.learning_paused === true ? "yes" : "no");
  } else {
    console.log("\n  ⚠ No CreatorTasteModel — cold-start picker or channel scrape not done yet.");
  }

  const textOverrideCount = await prisma.thumbnailVariant.count({
    where: {
      userId,
      headlineTextOverride: { not: null },
      brief: { sourceProjectId: projectId },
    },
  });
  console.log(`\n  Variants with headlineTextOverride (POST …/text re-render): ${textOverrideCount}`);

  const oscillationHist = await prisma.creatorTasteModelUpdateHistory.count({
    where: { userId, reason: "oscillation_pause" },
  });
  if (oscillationHist > 0) {
    console.log(`  CreatorTasteModelUpdateHistory (oscillation_pause): ${oscillationHist}`);
  }

  console.log("\n  ✓ Phase 5 DB smoke: caps within policy; learning rows summarized.");
  return { ok: true as const, reason: "ok" };
}

async function validateProjectCredits(projectId: string, userId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) return;

  const projectJobs = await prisma.job.findMany({
    where: { projectId },
    select: { id: true },
  });
  const idSet = new Set(projectJobs.map((j) => j.id));

  const jobIdList = Array.from(idSet);
  const ledgerForProject =
    jobIdList.length === 0
      ? []
      : await prisma.creditLedger.findMany({
          where: { userId, referenceId: { in: jobIdList } },
          orderBy: { createdAt: "desc" },
          select: { id: true, amount: true, reason: true, referenceType: true, referenceId: true, createdAt: true },
        });

  const ledgerRecent = await prisma.creditLedger.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 15,
    select: { id: true, amount: true, reason: true, referenceType: true, referenceId: true, createdAt: true },
  });

  console.log(`\n  CreditLedger (rows referencing this project’s Job ids): ${ledgerForProject.length}`);
  for (const l of ledgerForProject.slice(0, 15)) {
    console.log(`    ${l.amount} ${l.reason} ref=${l.referenceId?.slice(0, 14) ?? "—"} (${l.referenceType ?? "—"})`);
  }
  console.log(`\n  CreditLedger (last 15 user rows, any reference):`);
  for (const l of ledgerRecent) {
    const hit = l.referenceId && idSet.has(l.referenceId) ? " [this project]" : "";
    console.log(`    ${l.amount} ${l.reason} ref=${l.referenceId?.slice(0, 12) ?? "—"}${hit}`);
  }
}

async function validateProject(
  projectId: string,
  userId: string,
  label: string
): Promise<{
  phase4: Awaited<ReturnType<typeof validatePhase4Integration>> | null;
  phase5: Awaited<ReturnType<typeof validatePhase5Integration>> | null;
}> {
  section(`${label} — ${projectId}`);

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      title: true,
      status: true,
      sourceType: true,
      sourceUrl: true,
      sourceStorageKey: true,
      durationSeconds: true,
      candidateFrames: true,
      candidateFramesStatus: true,
      candidateFramesError: true,
      candidateFramesProgress: true,
      candidateFramesStep: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!project) {
    console.log("  ❌ Project not found or wrong userId.");
    return { phase4: null, phase5: null };
  }

  console.log("  Project");
  sub("title", project.title ?? "—");
  sub("status", project.status);
  sub("sourceType", project.sourceType);
  sub("sourceStorageKey", project.sourceStorageKey ? "✓ set" : "⚠ missing");
  sub("durationSeconds", project.durationSeconds ?? "—");
  sub("candidateFramesStatus", project.candidateFramesStatus ?? "—");
  sub("candidateFramesProgress", project.candidateFramesProgress ?? "—");
  sub("candidateFramesStep", project.candidateFramesStep ?? "—");
  if (project.candidateFramesError) sub("candidateFramesError", project.candidateFramesError.slice(0, 120));

  await validateProjectJobsAndArtifact(projectId, userId);

  await printThumbnailFlowDifferentiator(projectId, userId);

  const thumbJobs = await prisma.thumbnailGenerationJob.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  console.log(`\n  ThumbnailGenerationJob for project: ${thumbJobs.length}`);
  for (const tj of thumbJobs) {
    await validateThumbnailJobDeep(tj.id, userId);
  }

  await validateProjectFramesAndPhotos(projectId, userId);
  await validateProjectCredits(projectId, userId);

  const phase4 = await validatePhase4Integration(projectId, userId);
  const phase5 = await validatePhase5Integration(projectId, userId);
  return { phase4, phase5 };
}

async function validateUserAccounts(userId: string) {
  section("USER / AUTH (linked accounts)");
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      emailVerified: true,
      creditBalance: true,
      createdAt: true,
    },
  });
  if (!user) {
    console.log("  ❌ User not found");
    return;
  }
  sub("email", user.email);
  sub("name", user.name ?? "—");
  sub("creditBalance", user.creditBalance);
  sub("emailVerified", user.emailVerified?.toISOString() ?? "—");

  const accounts = await prisma.account.findMany({
    where: { userId },
    select: { id: true, provider: true, type: true, providerAccountId: true },
  });
  console.log(`\n  Account: ${accounts.length}`);
  for (const a of accounts) {
    console.log(`    ${a.provider} (${a.type})`);
  }

  const sessions = await prisma.session.count({ where: { userId } });
  console.log(`\n  Session rows: ${sessions} (active logins)`);
}

async function main() {
  const raw = process.argv.slice(2);
  const phase4Only = raw.includes("--phase4-only");
  const phase5Only = raw.includes("--phase5-only");
  const args = raw.filter((a) => a !== "--phase4-only" && a !== "--phase5-only");
  const userId = args[0];
  const projectIds = args.slice(1);

  if (!userId || projectIds.length === 0) {
    console.error(
      "Usage: npm run db:validate-e2e -- <userId> <projectId> [projectId...] [--phase4-only | --phase5-only]"
    );
    console.error("       --phase4-only  Skip Track A / artifact dumps; only Phase 4 §7.4 + multi-format gate.");
    console.error(
      "       --phase5-only  Skip Track A / artifact dumps; Phase 4 + Phase 5 gates (integration through selection UI policy)."
    );
    process.exit(1);
  }

  if (phase4Only && phase5Only) {
    console.warn("⚠ Both --phase4-only and --phase5-only set; using --phase5-only (includes Phase 4).\n");
  }

  if (phase4Only && !phase5Only) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) {
      console.error("❌ User not found.");
      process.exit(1);
    }
    section("PHASE 4 ONLY (user + project ownership)");
    sub("userId", user.id);
    sub("email", user.email ?? "—");

    for (const pid of projectIds) {
      const p = await prisma.project.findFirst({
        where: { id: pid, userId },
        select: { id: true, title: true },
      });
      if (!p) {
        console.log(`\n  ❌ Project ${pid}: not found or does not belong to this user.`);
        continue;
      }
      sub("project", `${p.title ?? "(no title)"} (${p.id})`);
      await validatePhase4Integration(pid, userId);
    }

    await prisma.$disconnect();
    console.log(`\n${"=".repeat(64)}\nDone (phase 4 only).\n`);
    return;
  }

  if (phase5Only) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) {
      console.error("❌ User not found.");
      process.exit(1);
    }
    section("PHASE 5 SMOKE (Phase 4 + Phase 5 DB gates — user + project ownership)");
    sub("userId", user.id);
    sub("email", user.email ?? "—");

    for (const pid of projectIds) {
      const p = await prisma.project.findFirst({
        where: { id: pid, userId },
        select: { id: true, title: true },
      });
      if (!p) {
        console.log(`\n  ❌ Project ${pid}: not found or does not belong to this user.`);
        continue;
      }
      sub("project", `${p.title ?? "(no title)"} (${p.id})`);
      await validatePhase4Integration(pid, userId);
      await validatePhase5Integration(pid, userId);
    }

    await prisma.$disconnect();
    console.log(`\n${"=".repeat(64)}\nDone (phase 5 smoke: Phase 4 + Phase 5).\n`);
    return;
  }

  await validateUserAccounts(userId);
  await validateUserTrackA(userId);
  await validateUserThumbnailGlobals(userId);

  const phase4ByProject = new Map<string, Awaited<ReturnType<typeof validatePhase4Integration>> | null>();
  const phase5ByProject = new Map<string, Awaited<ReturnType<typeof validatePhase5Integration>> | null>();
  let i = 1;
  for (const pid of projectIds) {
    const { phase4, phase5 } = await validateProject(pid, userId, `PROJECT ${i}`);
    phase4ByProject.set(pid, phase4);
    phase5ByProject.set(pid, phase5);
    i += 1;
  }

  section("SUMMARY CHECKS (manual vs docs/TESTING_full_stack_checklist.md)");
  const taste = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  const conn = await prisma.creatorYoutubeConnection.findUnique({ where: { userId } });
  const scrapeOk = await prisma.channelScrapeJob.findFirst({
    where: { userId, status: "complete" },
  });
  console.log(`  Track A: taste=${Boolean(taste)} youtube=${Boolean(conn)} scrape.complete=${Boolean(scrapeOk)}`);
  for (const pid of projectIds) {
    const p = await prisma.project.findFirst({ where: { id: pid, userId } });
    const art = await prisma.artifactPipelineRun.findFirst({
      where: { projectId: pid },
      orderBy: { createdAt: "desc" },
    });
    const tjobs = await prisma.thumbnailGenerationJob.findMany({ where: { projectId: pid } });
    const allComplete = tjobs.length > 0 && tjobs.every((t) => t.status === "complete");
    const p4 = phase4ByProject.get(pid);
    const p5 = phase5ByProject.get(pid);
    const p4Line =
      p4 == null ? "n/a" : p4.ok ? "ok" : `no (${p4.reason})`;
    const p5Line =
      p5 == null ? "n/a" : p5.ok ? "ok" : `no (${p5.reason})`;
    console.log(
      `  ${pid.slice(0, 12)}… project=${Boolean(p)} artifact=${art?.status ?? "none"} thumbJobs=${tjobs.length} allComplete=${allComplete} phase4=${p4Line} phase5=${p5Line}`
    );
  }

  await prisma.$disconnect();
  console.log(`\n${"=".repeat(64)}\nDone.\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
