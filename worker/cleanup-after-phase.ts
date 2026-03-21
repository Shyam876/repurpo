import { statSync } from "fs";
import path from "path";
import { rm } from "fs/promises";

import { PrismaClient } from "@prisma/client";

async function cleanupArtifactPipelines(prisma: PrismaClient, dryRun: boolean): Promise<void> {
  const count = await prisma.artifactPipelineRun.count();
  if (count === 0) {
    console.log("[cleanup] no artifact pipeline runs to delete");
    return;
  }
  if (dryRun) {
    console.log(`[dry-run] would delete ${count} artifact pipeline run(s) and related Jobs/JobOutputs`);
    return;
  }
  const runs = await prisma.artifactPipelineRun.findMany({
    select: { id: true, rootJobId: true },
  });
  for (const run of runs) {
    const children = await prisma.job.findMany({
      where: { artifactPipelineRunId: run.id },
      select: { id: true },
    });
    const childIds = children.map((c) => c.id);
    if (childIds.length) {
      await prisma.jobOutput.deleteMany({ where: { jobId: { in: childIds } } });
      await prisma.job.deleteMany({ where: { id: { in: childIds } } });
    }
    await prisma.jobOutput.deleteMany({ where: { jobId: run.rootJobId } });
    await prisma.job.delete({ where: { id: run.rootJobId } });
  }
  console.log(`[cleanup] deleted ${runs.length} artifact pipeline run(s)`);
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function repoRoot(): string {
  // worker/cleanup-after-phase.ts -> repoRoot
  return path.resolve(__dirname, "..");
}

async function maybeRmDir(targetPath: string, opts: { dryRun: boolean }): Promise<void> {
  const abs = path.resolve(targetPath);
  const root = repoRoot();
  if (!abs.startsWith(root)) {
    throw new Error(`Refusing to delete outside repo root: ${abs}`);
  }
  try {
    const st = statSync(abs);
    if (!st.isDirectory()) return;
  } catch {
    return; // doesn't exist
  }

  if (opts.dryRun) {
    console.log(`[dry-run] rm -rf ${abs}`);
    return;
  }

  await rm(abs, { recursive: true, force: true });
  console.log(`Removed ${abs}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage:
  npm run cleanup:phase -- --mode thumbnails|phase1|phase2|phase3|artifacts|all
  Options:
    --dry-run              Preview actions without deleting
    --no-cache             Skip deleting local caches/build outputs
    --no-db                 Skip DB cleanup (only delete cache/build)
    --wipe-job-output      Also wipe JobOutput + Job for a truly fresh e2e rerun
`);
    return;
  }

  const dryRun = Boolean(args["dry-run"]);
  const noCache = Boolean(args["no-cache"]);
  const noDb = Boolean(args["no-db"]);

  const mode = (typeof args.mode === "string" ? args.mode : "thumbnails").toLowerCase();
  const wipeJobOutput = Boolean(args["wipe-job-output"]);

  const prisma = new PrismaClient({ log: ["error"] });
  const root = repoRoot();

  // Default: wipe only thumbnail feature artifacts.
  const tablesByMode: Record<string, string[]> = {
    thumbnails: [
      "ThumbnailVariantRender",
      "ThumbnailVariant",
      "ThumbnailSelectionAbandonmentEvent",
      "ThumbnailSelectionEvent",
      "ThumbnailBrief",
      "ThumbnailGenerationJob",
      "VideoFrame",
      "VideoPhoto",
    ],
    // Taste model + ref thumbnail/style analyses used by Track A/B.
    phase1: [
      "CreatorTasteModelUpdateHistory",
      "CreatorReferenceThumbnail",
      "CreatorThumbnailStyleAnalysis",
      "CreatorTasteModel",
    ],
    // Phase 2 artifacts feed Track C.
    phase2: [
      "ThumbnailVariantRender",
      "ThumbnailVariant",
      "ThumbnailSelectionAbandonmentEvent",
      "ThumbnailSelectionEvent",
      "ThumbnailBrief",
      "ThumbnailGenerationJob",
      "VideoFrame",
      "VideoPhoto",
    ],
    // Phase 3 artifacts (trackc renders + any dependent tables).
    phase3: [
      "ThumbnailVariantRender",
      "ThumbnailVariant",
      "ThumbnailSelectionAbandonmentEvent",
      "ThumbnailSelectionEvent",
      "ThumbnailBrief",
      "ThumbnailGenerationJob",
      "VideoFrame",
      "VideoPhoto",
    ],
    // Extreme reset (still does not touch auth tables)
    all: [
      "CreatorTasteModelUpdateHistory",
      "CreatorTasteModel",
      "CreatorReferenceThumbnail",
      "CreatorThumbnailStyleAnalysis",
      "ThumbnailVariantRender",
      "ThumbnailVariant",
      "ThumbnailSelectionAbandonmentEvent",
      "ThumbnailSelectionEvent",
      "ThumbnailBrief",
      "ThumbnailGenerationJob",
      "VideoFrame",
      "VideoPhoto",
    ],
    // Post-upload artifact pipeline (ArtifactPipelineRun + related Job rows only)
    artifacts: [],
  };

  const tables = tablesByMode[mode];
  if (!tables) {
    throw new Error(`Unknown --mode: ${mode}`);
  }

  console.log(`[cleanup] mode=${mode}`);
  console.log(`[cleanup] dryRun=${dryRun}`);

  if (!noDb) {
    if (mode === "artifacts" || mode === "all") {
      await cleanupArtifactPipelines(prisma, dryRun);
    }

    if (mode !== "artifacts" && tables.length > 0) {
      // TRUNCATE is the simplest and deterministic way to remove *data* without dropping schema.
      // Note: we do not include auth tables; this script only targets thumbnail feature artifacts.
      const truncateStmt = `TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE;`;
      console.log(`[cleanup] ${dryRun ? "[dry-run] " : ""}TRUNCATE relevant tables (${tables.length})`);
      if (!dryRun) {
        await prisma.$executeRawUnsafe(truncateStmt);
      }
    }

    if (wipeJobOutput) {
      // Optional deep wipe for fully fresh e2e reruns.
      // WARNING: this may force re-running earlier pipeline stages.
      console.log(`[cleanup] wiping Job + JobOutput for thumbnail-related outputTypes`);
      if (!dryRun) {
        const jobOutputs = await prisma.jobOutput.findMany({
          where: { outputType: { in: ["thumbnails", "posters", "edit_suggestions"] } },
          select: { jobId: true },
        });
        const jobIds = Array.from(new Set(jobOutputs.map((j) => j.jobId)));
        if (jobIds.length) {
          await prisma.jobOutput.deleteMany({ where: { jobId: { in: jobIds } } });
          await prisma.job.deleteMany({ where: { id: { in: jobIds } } });
        }
      } else {
        console.log(`[dry-run] would wipe Job+JobOutput for outputTypes: thumbnails|posters|edit_suggestions`);
      }
    }
  }

  if (!noCache) {
    // Remove local caches/build outputs to force a clean app+worker runtime.
    await maybeRmDir(path.join(root, ".repurpo-cache"), { dryRun });
    await maybeRmDir(path.join(root, ".next"), { dryRun });
    await maybeRmDir(path.join(root, "dist-worker"), { dryRun });
  }

  await prisma.$disconnect();
  console.log(`[cleanup] done`);
}

main().catch((err) => {
  console.error(`[cleanup] failed:`, err);
  process.exit(1);
});

