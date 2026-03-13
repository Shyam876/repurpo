# Repurpo.AI — Build spec & tech stack

Concrete stack choices and per-component build spec. Complements [ARCHITECTURE.md](./ARCHITECTURE.md) and [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md).

---

## 1. Stack summary

| Concern | Choice | Rationale |
|--------|--------|-----------|
| **Frontend** | Next.js (App Router) | Single codebase, SSR/SSG for SEO later, API routes possible; keep bundle light. |
| **Backend** | Node (in Next.js or separate) | Same language as FE; start with Next.js API routes / Route Handlers for speed; split to standalone Node API if needed. |
| **Database** | PostgreSQL | Relational fit (users, projects, jobs, outputs, credits); strong ecosystem; easy to deploy (see below). |
| **Blob storage** | S3-compatible (AWS S3 or MinIO/Vercel Blob for dev) | Video/audio/images; store only references in Postgres. |
| **Queue** | Redis + BullMQ (or Inngest if we want serverless) | Job queue for workers; Redis is cache + queue, not primary DB. |
| **Auth** | NextAuth.js (Auth.js) or Clerk | Sign-in/sign-up, sessions, OAuth; minimal custom code. |
| **Transcription** | OpenAI Whisper API or AssemblyAI | Best quality/cost for speech-to-text; chapters/speaker diarization if needed. |
| **Text LLM** | Claude (Anthropic) or GPT-4 (OpenAI) | Chapters, titles, descriptions, tags, edit suggestions; pick one for consistency. |
| **Image** | Template-based + LLM for copy first; optional image-gen API | Thumbnails/posters: templates + text overlay cheaper and more controllable; add DALL·E/Replicate later if needed. |
| **Video processing** | FFmpeg (self-hosted or Lambda/Lambda-like) | Trim, scale, extract frames; no full NLE in MVP. |

---

## 2. Your questions answered

### 2.1 FE + BE: Next.js and Node, keep product light, later SEO/geo

- **Next.js** fits: App Router for routes and API (Route Handlers), server components to keep client bundle small, static/SSR for landing and SEO later.
- **Node** = same runtime; backend can live as Next.js API routes (Route Handlers) or a separate Express/Fastify app if we outgrow.
- **Light**: Lazy-load heavy UI (e.g. video player, review panels); avoid pulling in full editor; optimize images and fonts.

### 2.2 Storage: S3 + Postgres, DB not temp storage, deployment ease

- **S3 (or compatible)** for all binary blobs: original video, trimmed clips, thumbnails, posters, SRT/VTT. **Postgres only stores references** (e.g. `storage_key`, `bucket`, `content_type`).
- **Postgres as single source of truth** for users, projects, jobs, outputs, credits, auth data. Not for temp storage; Redis can hold short-lived job state/cache if needed.
- **Deployment-friendly DB options** (easiest first):
  - **Neon** or **Supabase** — Serverless Postgres, generous free tier, easy connect string, good for Vercel/Railway.
  - **Railway / Render** — Managed Postgres add-on, simple.
  - **AWS RDS** — More control, more ops; use when we need VPC/Compliance.
  Recommendation: start with **Neon** or **Supabase** for fastest deploy and scaling; both work with Prisma/Drizzle.

### 2.3 Which LLM serves us best for video-derived work?

We have **three kinds of work**, not one LLM for all:

| Task | Best fit | Why |
|------|----------|-----|
| **Transcription** | **OpenAI Whisper API** or **AssemblyAI** | Purpose-built for speech; Whisper is cheap and good; AssemblyAI adds chapters/speaker labels if we want. |
| **Text generation** (chapters, titles, descriptions, tags, edit suggestions) | **Claude (Anthropic)** or **GPT-4 (OpenAI)** | Both excellent for structured output (JSON); Claude often better at long context (full transcript); pick one and stick for prompts. |
| **Image generation** (thumbnails, posters) | **Templates + LLM for copy** in MVP | Predictable, cheap, fast; no “wrong face” issues. Optional: **DALL·E 3** or **Replicate** for “generated” look later. |

**Recommendation:** Whisper for transcription; **Claude** for all text (chapters, copy, edit suggestions) for strong long-context and JSON; templates + LLM for thumbnail/poster text and layout in v1.

---

## 3. Rest of the stack (best suited for this product)

- **ORM / DB client:** Prisma or Drizzle — migrations, type-safe access; both work with Neon/Supabase.
- **Validation:** Zod — request body, env, worker payloads.
- **File upload:** Multipart in Next.js (or presigned S3 upload from client) to avoid loading full video through API.
- **Job queue:** BullMQ with Redis — reliable, retries, priority; alternative: Inngest for serverless workers.
- **Workers runtime:** Node process (or serverless if we use Inngest); FFmpeg via `child_process` or a small container.
- **Env / secrets:** Env vars (e.g. Vercel/Railway); no secrets in DB except hashed tokens.
- **Monorepo (optional):** `apps/web` (Next.js), `apps/workers` (BullMQ workers), `packages/db` (Prisma + shared types) if we split early.

---

## 4. Build spec by component

### 4.1 Auth (sign-in / sign-up, user management)

- **Provider:** NextAuth.js (Auth.js) or Clerk.
  - NextAuth: free, flexible, self-hosted; we own user table and sessions.
  - Clerk: faster to ship (prebuilt UI, user management); paid at scale.
- **Features:**
  - Email + password sign-up/sign-in.
  - At least one OAuth (Google recommended for creators).
  - Session (JWT or DB session); protect API routes and server components.
  - **User record in Postgres:** `id`, `email`, `name`, `image`, `emailVerified`, `createdAt`; link to `credits` and `projects`.
- **Flows:** Sign up → verify email (optional) → onboarding (optional) → dashboard. Sign in → redirect to dashboard or return URL.

### 4.2 Project and job management

- **Project** = one “content piece” (one source video). Fields: `id`, `userId`, `title` (optional), `sourceType` (upload | url), `sourceUrl` or `sourceStorageKey`, `durationSeconds`, `status` (draft | processing | ready | failed), `createdAt`, `updatedAt`.
- **Job** = one run of the pipeline for that project. Fields: `id`, `projectId`, `status` (queued | analyzing | generating | completed | failed), `config` (JSON: platforms[], outputTypes[]), `creditsReserved`, `creditsDeducted`, `errorMessage`, `startedAt`, `completedAt`.
- **Outputs** = per-job, per-type. Stored in `job_outputs` (or similar): `jobId`, `outputType` (e.g. titles | clips | thumbnails), `platform` (nullable), `payload` (JSON or refs to S3 keys), `userEditedPayload` (nullable).
- **API:** Create project → upload or set URL → create job with config → enqueue → return job id. List projects (by user); get project + latest job + outputs; update output (user edit); download (ZIP or signed URLs).

### 4.3 Credits and pricing

- **Model:** Prepaid credits. User has a **balance**; each processing action **consumes** credits based on a **price table**.
- **Tables:**
  - `users` has `creditBalance` (integer, or separate `credit_ledger` for audit).
  - `credit_ledger` (optional but recommended): `userId`, `amount` (+ or -), `reason` (purchase | job_deduction | refund), `referenceType` (job | purchase), `referenceId`, `createdAt`.
  - `pricing` or config: e.g. “per minute of video transcribed”, “per clip”, “per thumbnail”, “per poster”.
- **Flow:**
  - On **job start**: Check balance ≥ estimated cost; reserve (optional) or deduct upfront; if insufficient, return 402.
  - On **job completion**: Deduct actual cost (or release reserve and deduct actual).
  - On **purchase**: Add credits (Stripe checkout → webhook → add to balance + ledger).
- **MVP pricing knobs:** Define units (e.g. 1 credit = 1 min transcript; 2 credits = 1 clip; 1 credit = 1 thumbnail set). No need complex tiers in v1; single “credits per action” table is enough.

### 4.4 Frontend (Next.js)

- **App Router:** `/` (landing), `/login`, `/signup`, `/dashboard` (project list), `/project/[id]` (upload → config → status → review → export).
- **Key flows:**
  - Upload: multipart or presigned S3 upload; then `POST /api/projects/[id]/job` with config.
  - Poll `GET /api/jobs/[id]` until status is completed/failed; then show review UI.
  - Review: load outputs by type; accept / edit / skip; `PATCH /api/jobs/[id]/outputs/[type]` for edits.
  - Export: `GET /api/jobs/[id]/export` → ZIP or list of signed URLs.
- **State:** React state + server data (fetch or RSC); no need for heavy global store in MVP.
- **Keep it light:** Dynamic import for video player and heavy components; optimize images (next/image).

### 4.5 API (Node / Next.js Route Handlers)

- **Auth:** Middleware or `getServerSession` on every protected route; reject 401 if no session.
- **Endpoints (suggested):**
  - `POST /api/projects` — create project (body: `sourceType`, `sourceUrl` or rely on upload).
  - `POST /api/projects/[id]/upload` — presigned URL or multipart upload; on success, set `sourceStorageKey` / `sourceUrl`.
  - `POST /api/projects/[id]/job` — body: `platforms[]`, `outputTypes[]`; validate credits, create job, enqueue; return `jobId`.
  - `GET /api/jobs/[id]` — job status + output summary (no heavy payloads).
  - `GET /api/jobs/[id]/outputs` — full outputs (refs + signed URLs where needed).
  - `PATCH /api/jobs/[id]/outputs/[type]` — save user edit.
  - `GET /api/jobs/[id]/export` — build ZIP or return signed URLs.
  - `GET /api/me` — current user + balance.
  - Credits: `GET /api/credits`, `POST /api/credits/purchase` (e.g. create Stripe session).
- **Validation:** Zod on body/query; type-safe and single source of truth.

### 4.6 Workers (BullMQ + Node)

- **Queue:** One queue (e.g. `repurpo-jobs`) or multiple (e.g. `analyze`, `generate`). Single queue with a “stage” in the job data is fine for MVP.
- **Stages:** (1) Ingest, (2) Analyze, (3) Generate (copy, captions, clips, thumbnails, posters, edit-suggestions). Either one job that runs stages in sequence or separate jobs chained (analyze → N generate jobs).
- **Worker process:** Node script that runs BullMQ worker; reads `jobId`, loads project + source from DB/storage; calls Whisper, LLM, FFmpeg, S3; writes back to DB and storage.
- **Idempotency:** Use `jobId` + stage; avoid double deduction of credits (e.g. deduct once when job is created or when first stage starts).
- **Retries:** Configure retries per job type; dead-letter or “failed” status in DB after max retries.

### 4.7 Storage (S3 + Postgres)

- **S3 buckets (or prefixes):** e.g. `uploads` (raw), `clips`, `thumbnails`, `posters`, `captions`. Private; access only via signed URLs from API.
- **Postgres:** No binary blobs. Tables reference assets by `bucket` + `key` or single `storage_key`; optional `content_type`, `size_bytes`.
- **Lifecycle (later):** Optional S3 lifecycle to delete or archive old uploads after 30/90 days to control cost.

### 4.8 External services (summary)

- **Whisper (or AssemblyAI):** Upload audio (extract with FFmpeg) or video URL; get transcript; optionally timestamps and chapters.
- **Claude (or GPT-4):** Prompt with transcript + timestamps; get JSON for chapters, titles, descriptions, tags, edit suggestions. Use structured output / tool use for reliability.
- **Templates (thumbnails/posters):** Store templates (e.g. HTML/Canvas or server-side image lib); fill with LLM-generated text and key frame or user image; render to PNG; upload to S3.
- **FFmpeg:** Extract audio for Whisper; extract frames for thumbnails; trim and scale for clips; run in worker process or Lambda.

---

## 5. Architecture pointers (auth, projects, credits)

These are first-class in the design:

1. **Sign-in / sign-up and user management**
   - Implement full sign-up and sign-in (email + OAuth).
   - One user → many projects; one project → many jobs (over time); current job is “latest” or explicitly selected.
   - All project and job APIs scoped by `userId` (from session).

2. **Credits and pricing**
   - Credits are the only way to pay for processing (no direct “pay per job” in MVP).
   - Balance checked before enqueueing; deduct on job start or on completion; ledger for transparency.
   - Purchase flow (e.g. Stripe) credits the balance; pricing table defines cost per action (per minute, per clip, per thumbnail set, etc.).

These are reflected in [ARCHITECTURE.md](./ARCHITECTURE.md) under “Product and business architecture” and implemented per the spec above.

---

## 6. Deployment (high level)

- **App:** Vercel (Next.js) or Railway/Render (Node + Next.js).
- **DB:** Neon or Supabase (Postgres).
- **Redis:** Upstash (serverless Redis) or Redis Cloud / Railway Redis for BullMQ.
- **S3:** AWS S3 or Vercel Blob / R2 for dev or small scale.
- **Workers:** Railway, Render, or Fly.io (long-running process); or Inngest on Vercel for serverless workers.
- **Secrets:** Env vars in each environment; rotate keys per env.

---

*References: [ARCHITECTURE.md](./ARCHITECTURE.md), [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md).*
