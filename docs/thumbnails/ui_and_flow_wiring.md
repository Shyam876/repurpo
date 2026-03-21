# Thumbnail + analysis UI wiring (reference)

End-to-end map of **screens → APIs → workers → DB** for the current app.

## Dashboard (`/dashboard`)

| UI | Backend | Worker / data |
|----|---------|----------------|
| **YouTube connect** (`YoutubeConnectSection`) | `POST /api/v1/creator/channel/connect` → Google → `GET /api/v1/creator/channel/connect/callback` | `channelScrape` BullMQ → `runChannelScrapeJobStage` → `CreatorReferenceThumbnail`, vision analyses, `CreatorTasteModel` |
| Google sign-in (elsewhere) | `auth.ts` `signIn` callback | Same scrape helper with **weekly** + dedupe; `forceRefresh` **false** |
| Explicit callback | Callback route | `enqueueChannelScrapeAfterExplicitConnect` → `forceRefresh` **true** (bypasses weekly in worker) |

**Scrape status:** `GET /api/v1/creator/channel/scrape-status` (API exists; dashboard UI can be extended).

---

## Project page (`/project/[id]`)

Shown **only after** `project.sourceStorageKey` is set (upload complete).

| Block | Purpose | APIs / jobs |
|-------|---------|-------------|
| **UploadSection** | S3 upload | `POST .../upload-url`, `PUT` S3, `POST .../upload-complete` → `prepareFrames`, `startArtifactPipelineForProject` |
| **ArtifactPipelineStatus** | Tier A+B artifact pipeline (transcript, analysis, copy, captions) | `GET /api/projects/[id]/artifacts/status` (poll), `POST .../artifacts/retry` |
| **ThumbnailV1Panel** | Track **B/C** (`ThumbnailGenerationJob`) | `POST /api/v1/thumbnails/generate`, `GET /api/v1/thumbnails/job/[id]`, photo upload APIs, `POST /api/v1/thumbnails/[variant_id]/select` |
| **JobConfigForm** | Legacy **processJob** kit (platforms, output types, **candidate frames** from `prepareFrames`) | `GET /api/v1/public/config` → if `thumbnail_legacy_process_job_disabled`, **thumbnails** output is hidden; else `POST /api/projects/[id]/job` → `processJob` may include legacy `runThumbnailsStage` unless `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true` (also enforced server-side) |

### Dependency graph (conceptual)

1. **Upload** → `prepareFrames` + **artifact pipeline** (if Redis).
2. **Transcript** for Track B can come from **artifact root** or **process job** (worker prefers process job `JobOutput` when both exist).
3. **Track A taste model** is **global per user** (from channel scrape), not per project — used when generating the brief in Track B.

---

## APIs not surfaced in project UI

| API | Used in UI? |
|-----|-------------|
| `GET /api/v1/creator/taste-model` | **Yes** — `ThumbnailV1Panel` shows load / missing / error (link to dashboard if missing) |
| `GET /api/v1/thumbnails/[variant_id]/download` | **Yes** — `ThumbnailV1Panel` fetches JSON for Instagram/LinkedIn links |
| `GET /api/v1/public/config` | **Yes** — JobConfigForm + job status page (legacy thumbnail visibility) |
| `PATCH /api/v1/thumbnails/[variant_id]/text` | **No** (if implemented for copy edits) |

---

## Env flags affecting behavior (no UI)

| Variable | Effect |
|----------|--------|
| `THUMBNAIL_TRACKC_ENABLED` | Default **on**; set `false`/`off` for legacy Sharp path in Track B/C |
| `THUMBNAIL_REQUIRE_TRANSCRIPT` | Fail Track B job if no transcript |
| `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE` | Skip legacy thumbnails stage in `processJob`; reject `thumbnails` in `POST /api/projects/[id]/job`; expose via `GET /api/v1/public/config` |
| `REDIS_URL` | Required for queues (artifact pipeline, scrape, thumbnails, process job) |

---

## Known product gaps

1. **Two thumbnail systems** when legacy is enabled: **Thumbnail v1 panel** (Track B/C) vs **Job config** (process job + legacy Gemini). With **`THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true`**, the kit hides legacy thumbnails and the API rejects that output type — prefer v1.
2. **Candidate frames** (`JobConfigForm`) feed the **legacy** path; Track B extracts its own frames — same video, duplicate extraction work.
3. **Track A** optional: briefs work with **null** taste model; UI doesn’t explain that connecting YouTube improves personalization.
4. **Ordering:** Generating v1 thumbnails **before** transcript exists yields empty-transcript behavior (or hard fail if `THUMBNAIL_REQUIRE_TRANSCRIPT=true`).
