# Full-stack testing checklist (artifact pipeline, thumbnails Track A–C, channel scrape)

Use this to validate **everything shipped so far**: post-upload artifact pipeline, `processJob` + Tier A+B clone, Track A (YouTube scrape + taste model), Track B/C thumbnail jobs, dashboard YouTube connect, and env flags.

---

## 1. Prerequisites

### Services

| Service | Why |
|--------|-----|
| **PostgreSQL** | Prisma / app + worker |
| **Redis** | BullMQ (`jobs` queue) — required for artifact steps, `processJob`, `prepareFrames`, `generateThumbnailJob`, `channelScrape` |
| **S3-compatible storage** | Uploads, frames, thumbnails, reference thumbs |

### Tools on PATH

- **`ffmpeg`** / **`ffprobe`** — ingest, frames, thumbnails worker stages

### Repo setup

```bash
cd repurpo
npm install
cp .env.example .env   # then fill values
npx prisma migrate deploy   # or: npm run db:migrate
npx prisma generate
```

**Critical `.env` fields for a full pass**

- `DATABASE_URL`, `REDIS_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL` (e.g. `http://localhost:3000`)
- `S3_*` bucket + credentials
- Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (for Google sign-in + YouTube readonly)
- Transcription: `OPENAI_API_KEY` (if `TRANSCRIPTION_PROVIDER=whisper`) or AssemblyAI
- Analysis/copy: `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`

**Optional but useful**

- `YOUTUBE_API_KEY` — channel scrape search/list (recommended for Track A)
- Thumbnail flags (see section 7)

---

## 2. Processes to run (local)

Use **three terminals** (app + worker; Redis/Postgres separate or Docker).

```bash
# Terminal 1 — Next.js
npm run dev

# Terminal 2 — BullMQ worker (same .env / cwd as project root)
npm run worker
```

Confirm worker logs:

- `[repurpo worker] Starting...`
- `[queue] Jobs queue connected to Redis: ...`
- `Queue: "jobs", Redis: ...`

If `REDIS_URL` is missing, the **web** process will warn and **job enqueue will fail** — fix before testing queues.

---

## 3. Quick health checks (no UI)

```bash
npx prisma migrate status
npm run db:studio
# Types / lint
npx tsc --noEmit
npm run lint
```

**End-to-end DB validation (Track A + artifact pipeline + Track B/C thumbnails + Phase 4 gate)** — dumps all linked tables for a user and one or more projects:

```bash
npm run db:validate-e2e -- <userId> <projectId> [projectId...]
# Example:
# npm run db:validate-e2e -- cmn018qz9000013539m1h9hpy cmn01lxrd0001r0fnn4ho9rd1

# Phase 4 smoke only (§7.4 + multi-format renders — skips large Track A / global dumps):
npm run db:validate-e2e -- <userId> <projectId> --phase4-only

# Phase 5 smoke (Phase 4 gate + regen/failed caps + selection/abandon/taste params — same skips as phase4-only):
npm run db:validate-e2e -- <userId> <projectId> --phase5-only
```

Uses `scripts/validate-e2e-data.ts` (covers `CreatorYoutubeConnection`, `ChannelScrapeJob`, `CreatorTasteModel`, `CreatorTasteModelUpdateHistory`, `CreatorReferenceThumbnail`, `CreatorThumbnailStyleAnalysis`, `Project`, `ArtifactPipelineRun`, `Job`, `JobOutput`, `ThumbnailGenerationJob`, `ThumbnailBrief`, `ThumbnailVariant`, `ThumbnailVariantRender`, `ThumbnailSelectionEvent`, `ThumbnailSelectionAbandonmentEvent`, `VideoFrame`, `VideoPhoto`, `CreditLedger`, `Account`, `Session`). Per project it prints a **thumbnail flow differentiator** (heuristic: `VideoPhoto` rows vs `ThumbnailBrief.useUploadedPhoto` / `photoId` vs per-job `trackb:` frames) to separate **generate v1 from video** vs **reference uploads**. **Phase 4:** for each project, validates the latest **completed** `ThumbnailGenerationJob` + brief — four variant types, **YouTube** asset (`imageStorageKey` or `youtube` render), and **Instagram** / **LinkedIn** `ThumbnailVariantRender` rows (matches `docs/thumbnails/phase4_integration_execution_plan.md` multi-format expectations). **Phase 5:** per project, checks completed job count ≤ 4, failed jobs in last 24h ≤ 5, prints selection/abandon counts, `taste.parameters` (`scrape_baseline_archetype`, `learning_paused`), text-override count, and oscillation history rows (see `docs/thumbnails/phase5_selection_ui_execution_plan.md`). The final summary line includes `phase4=ok` / `phase4=no (reason)` and `phase5=ok` / `phase5=no (reason)`. Set `NODE_ENV=production` to silence Prisma query logging from `lib/db.ts`.

---

## 4. Track A — YouTube / taste model / channel scrape

### 4a. Google sign-in path

1. Sign in with **Google** (`/login` or `/signup`).
2. **Expected:** `CreatorYoutubeConnection` row; if tokens valid + weekly window allows, a **`ChannelScrapeJob`** is created and **enqueued** (check worker logs for `Channel scrape job received`).
3. **DB (Prisma Studio):** `ChannelScrapeJob` → should move `queued` → `scraping` → `complete` / `skipped` / `failed`; `CreatorYoutubeConnection.lastScrapedAt` updated on success; `CreatorTasteModel` may appear after aggregation.

### 4b. Dashboard explicit connect

1. Open `/dashboard`.
2. Use **“Connect / refresh YouTube access”** (calls `POST /api/v1/creator/channel/connect`, then Google).
3. After redirect, URL may include `youtubeTokenStatus`, `queueMissing=1` if Redis missing in **web** process.
4. **Expected:** New scrape job with **`forceRefresh: true`** (see `ChannelScrapeJob` table) — worker should **not** skip for weekly quota on that job (explicit reconnect).

### 4c. Taste model API

```http
GET /api/v1/creator/taste-model
Cookie: (session)
```

- **200** + `tasteModel` after scrape + aggregation.
- **404** if no model yet — **Thumbnail v1 panel** should show optional Track A message + link to dashboard.

### 4d. Learning loop (selection)

After a thumbnail v1 job completes (section 6), pick **“Select variant”** on a variant.

- **POST** `/api/v1/thumbnails/{variant_id}/select` with `{ "source": "user_selection" }`
- **Expected:** 200 + updated `tasteModel`; `ThumbnailSelectionEvent` row in DB.

---

## 5. Upload + artifact pipeline (Tier A+B)

### Steps

1. Create a project from `/dashboard` → open `/project/[id]`.
2. Upload a **short video with clear audio** (faster ASR).
3. Watch **“Video analysis (Tier A+B)”** — should poll `GET /api/projects/[id]/artifacts/status` and show steps moving.
4. **Worker logs:** `artifactPipelineStep`, transcription, analysis, etc.

### Failure / retry

- With a failed step, use **Retry** (calls `POST /api/projects/[id]/artifacts/retry`) and confirm job re-queues.
- **Upload-complete response** should include `artifactPipeline`, `queueConfigured`, `warnings` when applicable.

### No Redis

- Temporarily unset `REDIS_URL` in **web** only and upload — expect warnings / pipeline not started; restore Redis for normal testing.

---

## 6. Thumbnail v1 — Track B/C (`ThumbnailGenerationJob`)

### Preconditions

- Project has **`sourceStorageKey`** (upload done).
- Best results: **artifact pipeline completed** (transcript on artifact or cloned job) **or** transcript from **`processJob`** (section 7).

### UI

1. On `/project/[id]`, open **Thumbnail Flow (v1)**.
2. Confirm **Track A** line (taste model loaded / optional dashboard link).
3. **Generate v1 thumbnails** → note `job:` id → wait for **Status: complete**.
4. Optional: upload **reference photos** (Phase 2), then generate again.
5. **Select variant** to test learning loop (section 4d).

### API-only

```http
POST /api/v1/thumbnails/generate
{ "video_id": "<projectId>" }

GET /api/v1/thumbnails/job/<thumbnailJobId>
GET /api/v1/public/config
```

### Env matrix (restart worker after changes)

| Env | Test |
|-----|------|
| Default (unset) | **Track C** composer path should run (`THUMBNAIL_TRACKC_ENABLED` default on) |
| `THUMBNAIL_TRACKC_ENABLED=false` | Legacy Sharp path in thumbnail job |
| `THUMBNAIL_REQUIRE_TRANSCRIPT=true` | Generate **before** transcript exists → job should **fail** with clear error; after transcript exists → success |

---

## 7. Process job (“Publish kit”) + Tier A+B clone + legacy thumbnails

1. On same project, open **job config** (platforms + output types).
2. Include **transcript** chain + **thumbnails** / **posters** as required by your dependency rules.
3. **Start job** — worker runs `processJob`.

### Clone path

- If **artifact pipeline already completed** for the project, worker should log **Tier A+B cloned** and **skip** ASR/analysis/copy/captions, then continue clips / thumbnails / posters.

### Legacy Gemini stage + Phase 4 cutover

- Default: `runThumbnailsStage` may run if `thumbnails` in config.
- Set **`THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true`** (app + worker env) → legacy stage skipped; **`POST /api/projects/[id]/job`** returns **400** if the client sends **`thumbnails`** in `outputTypes`.
- **`GET /api/v1/public/config`** returns `{ thumbnail_legacy_process_job_disabled: true }` — **JobConfigForm** hides the legacy thumbnails checkbox and **job status page** hides legacy thumbnail grids (points users to Thumbnail v1 on the project page).

### Auto Track B enqueue

- If config includes **`thumbnails`** or **`posters`**, after transcript the worker calls **`maybeAutoEnqueueTrackBThumbnailJob`** — check for a **second** `ThumbnailGenerationJob` in DB/logs if no active job exists.

---

## 8. Cleanup / reset (local dev)

```bash
# Artifact pipeline DB rows only
npm run cleanup:phase -- --mode artifacts --dry-run
npm run cleanup:phase -- --mode artifacts

# Thumbnail tables (see script help)
npm run cleanup:phase -- --mode thumbnails --dry-run
```

Review `worker/cleanup-after-phase.ts` for full `--mode` list.

### Nuclear: empty **all** application tables (Postgres)

```bash
npm run db:wipe -- --dry-run   # list tables only
npm run db:wipe -- --yes       # TRUNCATE all public tables (keeps _prisma_migrations)
```

- **Keeps** `_prisma_migrations` by default (schema + migration history unchanged).
- Optional: `--include-migrations` then run `npx prisma migrate deploy`.
- See `scripts/wipe-database.ts` for flags.

---

## 9. Regression checklist (5 minutes)

- [ ] `npm run dev` + `npm run worker` both up; Redis reachable.
- [ ] `npx prisma migrate deploy` applied (includes **`ChannelScrapeJob.forceRefresh`**, artifact pipeline tables).
- [ ] Upload → artifact UI shows progress → completes or retry works.
- [ ] Thumbnail v1 → completes → variants visible → select variant → taste API reflects update.
- [ ] With **`THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true`**: `GET /api/v1/public/config` → `thumbnail_legacy_process_job_disabled: true`; starting a process job **with thumbnails** fails with `LEGACY_THUMBNAILS_DISABLED`.
- [ ] Dashboard YouTube connect opens OAuth; scrape runs or skips with clear DB state.
- [ ] Process job with prior artifact completion logs **clone** and skips duplicate ASR when expected.

---

## 10. Where to read wiring

- `docs/thumbnails/ui_and_flow_wiring.md` — UI ↔ API ↔ worker map  
- `docs/artifacts/artifact_pipeline_build_plan.md` — artifact pipeline  
- `docs/thumbnails/phase1_trackA_implementation_checklist.md` — Track A  
- `docs/thumbnails/phase2_trackB_execution_plan.md` — Track B  
- `docs/thumbnails/phase3_trackC_execution_plan.md` — Track C  
- `docs/thumbnails/phase4_integration_execution_plan.md` — Phase 4 integration + cutover  
- `docs/api/openapi-v1-thumbnails.yaml` — OpenAPI fragment for v1 thumbnails  
- `docs/api/authentication.md` — session vs Bearer  

---

## 11. Common failures

| Symptom | Check |
|--------|--------|
| Jobs never run | `REDIS_URL` in **both** app env and worker; worker process actually running |
| Scrape never runs | Queue + worker; tokens `valid`; weekly skip / `forceRefresh`; `YOUTUBE_API_KEY` optional |
| No transcript for thumbnails | Run artifact pipeline and/or process job; or disable `THUMBNAIL_REQUIRE_TRANSCRIPT` for dev |
| Prisma errors on `forceRefresh` | Run migrations (`20260321140000_channel_scrape_force_refresh`) |
