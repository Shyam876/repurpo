# Post-upload artifact pipeline (implemented)

## Behavior

- On successful **video upload** (`POST /api/projects/[id]/upload-complete`), after S3 verification the app enqueues:
  1. `prepareFrames` (unchanged)
  2. **`startArtifactPipelineForProject`** — Tier A+B artifact pipeline

## Pattern A (parent + child jobs)

- **Root `Job`**: owns all `JobOutput` rows (transcript, chapters, moments, copy, captions).
- **Child `Job` rows**: one per step (`ingest` → `transcript` → `analysis` → `captions` → `copy`) for **status and per-step retries**; they reference the root via `artifactRootJobId`.
- **`ArtifactPipelineRun`**: links `projectId`, `rootJobId`, run status, `currentStep`, and errors for UI.

## Queue

- BullMQ job name: `artifactPipelineStep`
- Payload: `{ stepJobId: string }`
- Each step completes and enqueues the **next** child job only (no full pipeline restart on retry).

## Config (Tier A+B)

- Default root job `config`: `{ platforms: ["youtube"], outputTypes: ["copy", "captions"] }`
- Transcript and analysis always run as stages; copy/captions stages read this config.

## API

- `GET /api/projects/[id]/artifacts/status` — latest pipeline run + per-step status (UI polls while run is active; stops when `completed` or `failed`).
- `POST /api/projects/[id]/artifacts/retry` — resume from first non-completed step (re-queues BullMQ with a fresh job id).
- `POST /api/projects/[id]/upload-complete` — awaits `startArtifactPipelineForProject`; response includes `queueConfigured`, `artifactPipeline` (`started`, ids, `warnings`), and top-level `warnings` (e.g. Redis unavailable, duplicate active run).

## Failure semantics

- On pipeline or legacy `processJob` failure, **`project.status` → `failed`** (not left in a “ready” state).
- If the artifact pipeline completed before `processJob` runs, **`cloneArtifactTierABToProcessJob`** copies Tier A+B outputs onto the process job so transcription/analysis/copy/captions are skipped (monolith still runs clips, thumbnails, etc.).

## Worker

- `artifactPipelineStep` and `processJob` queues use **concurrency 2** so prepare-frames and artifact steps can make progress in parallel when multiple workers exist.
- Step runner uses **enqueue retries** for the next BullMQ step.

## Cleanup (local / dev reset)

- `npm run cleanup:phase -- --mode artifacts` — deletes `ArtifactPipelineRun` rows and related `Job`/`JobOutput` for the artifact pipeline (also runs as part of `--mode all` before thumbnail table truncates).

## Migrations

- `prisma/migrations/20260321120000_artifact_pipeline_parent_child_jobs/`

## Related code

- `lib/artifact-pipeline/start.ts` — create run + jobs + enqueue first step
- `lib/artifact-pipeline/resolve.ts` — `JobOutput` keyed to root job id
- `worker/stages/artifact-pipeline-step.ts` — step runner
- Stages updated: `transcription.ts`, `analysis.ts`, `copy.ts`, `captions.ts`
