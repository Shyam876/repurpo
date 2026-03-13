# Repurpo.AI — Architecture

High-level architecture for the MVP: upload video → ready-to-publish kit. See [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md) for scope.

---

## 1. High-level layers

| Layer | Role |
|-------|------|
| **Client (web app)** | Upload, configure, monitor jobs, review outputs, download |
| **API (backend)** | Auth, project/job CRUD, orchestration, serving metadata and asset URLs |
| **Workers (async jobs)** | Heavy work: transcription, analysis, clip generation, thumbnails, posters, copy |
| **Storage** | Raw uploads, processed assets, DB for users/jobs/outputs |
| **External services** | Transcription, LLM, image gen, optional video processing (e.g. cloud encoding) |

---

## 2. Components in the app

### Frontend

- **Web app (SPA or SSR)**
  - Upload (file or URL).
  - Project/session: one video = one “project” or “job”.
  - Config: platform multi-select, output multi-select (edits, shorts, titles, captions, tags, thumbnails, posters).
  - Job status: progress, errors, “ready” state per output type.
  - Review UI: list of suggestions per type (edits, clips, titles, thumbnails, etc.) with accept / edit / skip.
  - Export: download kit (ZIP or per-file), copy text (titles, descriptions, tags).

### Backend (API)

- **Auth** — Sign up / sign in (email or OAuth); session or JWT; optional “brand kit” per user.
- **Projects / jobs** — Create project → upload video → create “generation job” with selected options; list jobs, get job status and result.
- **Assets and outputs** — Store references to every generated artifact (clip URL, thumbnail URL, SRT URL, text blobs); API to read/update (e.g. user edits title) and to get download links.
- **Orchestration** — One “run pipeline” endpoint: validate input, create job, enqueue to workers, return job id. Optionally webhooks or polling for “job done”.

### Workers (background)

- **Ingest** — Download from URL or accept upload; validate format/duration; store in object storage; trigger “analyze” step.
- **Analyze** — Transcribe (external API); run chapter/hook/moment detection (LLM + optional simple rules); extract key frames; save transcript, chapters, moments, frame refs to DB/storage.
- **Copy** — Titles, descriptions, tags/hashtags (LLM), per platform; store in DB.
- **Captions** — From transcript → SRT/VTT for main video and per clip; store files.
- **Clips** — From chapters + moments: compute in/out, aspect ratio (9:16, 1:1); call video trim/encode (FFmpeg or cloud); upload to storage; attach caption file and hook text.
- **Thumbnails** — Pick/refine frame or user image; generate N concepts (templates + text from LLM, or image-gen API); upload; store refs.
- **Posters** — Same idea: template + headline/CTA per platform; render or generate; upload; store refs.
- **Edit suggestions** — LLM (or rules) over transcript + timestamps → list of suggestions (cut, tighten, lower-third); store as structured list (no re-encode in MVP).

### Storage

- **Object storage (e.g. S3)** — Original video, trimmed clips, thumbnails, posters, SRT/VTT files; private URLs with expiry for download.
- **Database** — Users; projects; jobs (status, input config, error messages); outputs (type, platform, storage key, text content, user edits).

### External / third-party

- **Transcription** — Whisper API, AssemblyAI, or similar.
- **LLM** — For chapters, hooks, titles, descriptions, tags, edit suggestions (e.g. OpenAI, Claude, or open-source).
- **Image** — Thumbnails/posters: template engine + assets, or image-gen API if we want “generated” look.
- **Video (optional)** — FFmpeg on our side, or Mux/AWS MediaConvert for trim/encode if we don’t want to run FFmpeg ourselves.

---

## 3. Data flow

1. **User** creates project, uploads video (or pastes URL).
2. **API** stores video, creates job with “requested outputs” and “platforms”, enqueues **Ingest** then **Analyze**.
3. **Analyze** writes: transcript, chapters, moments, key frames.
4. **API / orchestrator** enqueues N worker types based on config (copy, captions, clips, thumbnails, posters, edit suggestions).
5. **Workers** read from storage/DB, call external APIs, write results back to DB + object storage.
6. **API** marks job (or per-output) “ready”; frontend polls or gets webhook.
7. **User** opens review UI; API serves list of outputs + signed URLs for assets.
8. **User** accepts/edits/skips; edits saved in DB.
9. **Export** = API builds ZIP (or list of links) from final outputs; user downloads.

---

## 4. Domains / bounded areas (for later scaling)

| Domain | Contents |
|--------|----------|
| **Identity** | Users, auth, brand kit |
| **Media** | Video upload, storage keys, formats, duration |
| **Analysis** | Transcript, chapters, moments, frames (read-only after compute) |
| **Copy** | Titles, descriptions, tags, hashtags (per platform) |
| **Captions** | SRT/VTT, per video and per clip |
| **Clips** | Shorts/reels: trim spec, file URL, caption ref, hook text |
| **Visuals** | Thumbnails and posters (concepts, variants, platform sizes) |
| **Edits** | Suggested edits (timestamps + type); no rendered video in MVP |

Keeping these boundaries in mind will make it easier to add features (e.g. “apply edits” or “direct publish”) without tangling everything.

---

## 5. Non-functionals to design for

- **Async** — All heavy work in workers; API responds quickly with job id.
- **Idempotency / retries** — Workers idempotent where possible; retry with backoff on transient failures.
- **Cost** — Video and AI are expensive; consider limits per user (e.g. video length, concurrent jobs) and clear pricing later.
- **Security** — Auth on every request; signed URLs for assets; no public access to raw uploads.
- **Observability** — Logs, job duration, failure reasons; later add metrics (e.g. queue depth, cost per job).

---

## 6. Product and business architecture

Two cross-cutting concerns that shape the system:

1. **Sign-in / sign-up and user & project management**
   - Full auth flow (email + OAuth); session or JWT; user record in DB.
   - One user owns many **projects** (one project = one source video).
   - Each project can have multiple **jobs** over time (e.g. re-run with different platforms); we operate on “current” or selected job.
   - All project and job APIs are scoped by the authenticated user (no cross-user access).

2. **Pricing: credits system**
   - Users hold a **credit balance** (prepaid). Processing consumes credits according to a **price table** (e.g. per minute transcribed, per clip, per thumbnail set).
   - Before enqueueing a job we **check balance** and either **reserve** or **deduct**; on failure we refund or do not deduct.
   - **Purchases** (e.g. Stripe) add credits to the balance; optional **ledger** (credit_ledger) for audit and history.
   - DB is source of truth for balance and ledger; no temporary storage of “pending” credits in Redis beyond job lifecycle.

Detailed spec: [BUILD_SPEC.md](./BUILD_SPEC.md) (auth, projects, credits, API, workers).

---

## 7. Out of scope for MVP (architecture)

- No real-time streaming of analysis (polling is enough).
- No direct publish to YouTube/Instagram etc. (download-only).
- No multi-tenant teams or approval workflows.
- No built-in video editor (we output suggestions/EDL only).
- No analytics pipeline (ingesting platform stats) in v1.

---

*References: [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [BUILD_SPEC.md](./BUILD_SPEC.md).*
