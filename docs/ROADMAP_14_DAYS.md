# Repurpo.AI — 14-day delivery roadmap

Deliverable: full MVP per [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md) and [BUILD_SPEC.md](./BUILD_SPEC.md). Each day is a checkpoint; adjust as needed.

---

## Day 1 — Foundation & project setup

**Goal:** Repo, Next.js app, DB schema, env, basic layout.

- Next.js 14+ (App Router), TypeScript, Tailwind CSS.
- Prisma + PostgreSQL schema: `User`, `Project`, `Job`, `JobOutput`, `CreditLedger`; optional `Pricing` or config.
- `.env.example` with `DATABASE_URL`, `NEXTAUTH_*`, `S3_*`, `REDIS_URL`, etc.
- App layout: root layout, landing at `/`, link to docs; no auth yet.
- README with setup instructions.

**Outcome:** `npm run dev` runs; DB migrates; landing page loads.

**Done:** Next.js 14 (App Router), TypeScript, Tailwind, Prisma schema (User, Project, Job, JobOutput, CreditLedger), `.env.example`, `lib/db.ts`, landing + `/docs`, `/dashboard`, `/login` placeholders, README. Run `npm run db:push` after setting `DATABASE_URL`.

---

## Day 2 — Auth

**Goal:** Sign-in / sign-up, protected routes, user in DB.

- NextAuth.js (Auth.js) with Google OAuth + credentials (email/password).
- Prisma adapter: sync `User` and `Account`/`Session` if using DB sessions.
- Middleware: protect `/dashboard`, `/project/*`; redirect unauthenticated to `/login`.
- Pages: `/login`, `/signup`, `/dashboard` (empty or placeholder).
- `GET /api/auth/session` or use `getServerSession` in API/layouts.

**Outcome:** User can sign up/in; dashboard is protected; user record exists in Postgres.

---

## Day 3 — Projects & upload (API + UI)

**Goal:** Create project, upload video to S3, list projects.

- API: `POST /api/projects` (create), `GET /api/projects` (list by user).
- S3 (or Vercel Blob): presigned PUT/POST for upload or multipart upload via API; store key in `Project.sourceStorageKey`.
- Dashboard: list projects, "New project" button → create project → upload UI (file picker + presigned upload or API upload).
- Project detail page: `/project/[id]` — show project info and upload status; no job yet.

**Outcome:** User can create a project and upload a video; project appears in dashboard with source stored in S3.

---

## Day 4 — Job creation & queue

**Goal:** Create job with config, enqueue to BullMQ, worker stub.

- `Job` model: `projectId`, `status`, `config` (platforms, outputTypes), `creditsReserved`, `creditsDeducted`, timestamps.
- API: `POST /api/projects/[id]/job` — body: `platforms[]`, `outputTypes[]`; create job, enqueue to Redis (BullMQ); return `jobId`.
- Worker process (separate Node script or same repo): BullMQ worker that receives job, sets status to `analyzing`, then completes (no real work yet).
- Frontend: on project detail, after upload, show config form (platforms + output types) → submit → redirect to `/project/[id]/job/[jobId]` with status polling.

**Outcome:** Creating a job enqueues it; worker runs and updates status; frontend shows "processing" then "completed" (stub).

---

## Day 5 — Ingest & analyze worker

**Goal:** Ingest validates file and metadata; analyze produces transcript + chapters + moments.

- Ingest step: read project source from S3; validate format/duration (FFmpeg or metadata lib); update project `durationSeconds`; optionally store metadata.
- Analyze step: extract audio (FFmpeg) → call Whisper API for transcript with timestamps; store transcript in DB or `JobOutput` (type `transcript`). Call Claude (or LLM) with transcript → chapters + highlight moments (JSON); store in `JobOutput` or dedicated analysis table.
- Worker pipeline: run Ingest then Analyze in sequence; update job status (`analyzing` → then next stage); write all analysis outputs so later workers can read them.

**Outcome:** End-to-end: upload → job → worker runs ingest + analyze; transcript and chapters/moments stored for the job.

---

## Day 6 — Copy & captions workers

**Goal:** Titles/descriptions/tags and SRT captions generated and stored.

- Copy worker: read transcript + chapters from job; call LLM for titles (variants), descriptions, tags/hashtags per selected platform; write to `JobOutput` (type `copy` or per-type: `titles`, `descriptions`, `tags`).
- Captions worker: from transcript → generate SRT for full video; upload SRT to S3; save ref in `JobOutput` (type `captions`). Optionally per-clip SRT later (Day 7).
- Wire both into pipeline: after analyze, enqueue copy and captions (or run in same worker process in sequence); mark job outputs when done.

**Outcome:** Job has copy (titles, descriptions, tags) and main-video captions (SRT) in outputs.

---

## Day 7 — Clips worker

**Goal:** Shorts/clips generated (trim, 9:16), SRT per clip, hook text.

- Clip detection: from chapters + moments, build clip specs (in/out time, target duration, platform).
- FFmpeg: trim segment, scale to 9:16 (or 1:1 for LinkedIn); output to S3; generate SRT for that segment; optional hook text from LLM.
- Worker: for each clip spec, run FFmpeg, upload clip + SRT; save refs and metadata in `JobOutput` (type `clips`, payload: array of { url, srtUrl, hook, platform }).

**Outcome:** Job has clips (video files + captions + hooks) in outputs.

---

## Day 8 — Thumbnails & posters workers

**Goal:** Thumbnail concepts and poster images generated and stored.

- Thumbnails: extract key frame (FFmpeg) or use first frame; LLM for headline variants; template (e.g. Sharp/Canvas) to overlay text on image; render N concepts; upload to S3; save refs in `JobOutput` (type `thumbnails`).
- Posters: same idea — template + headline/CTA per platform; render per platform size; upload; save in `JobOutput` (type `posters`).
- Both workers run after copy (so they can use title/copy for text).

**Outcome:** Job has thumbnails and posters in outputs.

---

## Day 9 — Edit suggestions worker

**Goal:** LLM produces list of edit suggestions (cut, tighten, lower-third); stored as JSON.

- Worker: read transcript + timestamps; call LLM for structured list of suggestions (start/end, type, description); write to `JobOutput` (type `edit_suggestions`, payload: array of suggestions).
- No video re-encode; output is suggestions only for user to apply elsewhere.

**Outcome:** Job has edit suggestions in outputs.

---

## Day 10 — Credits & pricing

**Goal:** Credit balance, deduction on job, ledger, pricing config.

- Schema: `User.creditBalance` (or dedicated table); `CreditLedger` (userId, amount, reason, referenceType, referenceId); pricing config (e.g. per minute, per clip, per thumbnail set).
- On job create: estimate cost from config + duration; check balance ≥ estimate; deduct upfront (or reserve); if insufficient, return 402.
- On job completion: optional true-up (refund over-deduct or deduct under); append ledger entry for deduction.
- API: `GET /api/me` includes `creditBalance`; `GET /api/credits/history` (ledger); seed or config pricing.

**Outcome:** Jobs consume credits; balance and history visible; insufficient credits block job creation.

---

## Day 11 — Pipeline orchestration & outputs API

**Goal:** Full pipeline (analyze → all generate steps); API serves outputs with signed URLs.

- Orchestrator: after analyze completes, enqueue or run copy, captions, clips, thumbnails, posters, edit-suggestions (only for selected output types in job config); mark job `generating` then `completed` when all done; handle partial failure (e.g. mark job completed with some outputs failed).
- API: `GET /api/jobs/[id]` — status, summary. `GET /api/jobs/[id]/outputs` — full outputs with signed S3 URLs for assets (clips, thumbnails, posters, caption files).
- API: `PATCH /api/jobs/[id]/outputs/[type]` — save user-edited payload (e.g. chosen title, edited description).

**Outcome:** One job run produces all selected outputs; frontend can fetch outputs and signed URLs; user edits persist.

---

## Day 12 — Review UI & export

**Goal:** User reviews each output type; accept/edit/skip; export kit.

- Review page: `/project/[id]/job/[jobId]/review` — load outputs by type; show titles (pick one or edit), descriptions, tags, clips (preview + download), thumbnails (pick), posters (download), edit suggestions (list). Buttons: Accept, Edit, Skip; edits saved via PATCH.
- Export: `GET /api/jobs/[id]/export` — build ZIP of all accepted assets + copy (or return JSON of signed URLs). Frontend: "Download kit" button.
- Polling or real-time: ensure job status and outputs are refreshed when worker finishes.

**Outcome:** User can review all outputs, edit/save, and download a single kit (ZIP or links).

---

## Day 13 — Polish & purchase flow

**Goal:** Error handling, pricing UI, add credits (Stripe or mock).

- Error handling: job failed state, retry or support message; loading and empty states in UI.
- Pricing table: show in UI (e.g. "X credits per minute", "Y per clip"); display balance prominently.
- Purchase: Stripe Checkout (or mock "Add 100 credits") → webhook credits `credit_ledger` and `User.creditBalance`; success/cancel redirect.
- Dashboard: show balance; link to purchase.

**Outcome:** Robust UX; users can buy credits and see pricing.

---

## Day 14 — Test & deploy

**Goal:** Smoke test full flow; deploy app, DB, Redis, S3, worker.

- Smoke test: sign up → create project → upload → create job (all outputs) → wait for completion → review → export; buy credits.
- Fix critical bugs; document known limitations.
- Deploy: Vercel (Next.js), Neon or Supabase (Postgres), Upstash or Redis Cloud (Redis), S3 (or R2); worker on Railway, Render, or Fly.io. Env vars in each environment.
- README: setup, env vars, how to run worker locally and in prod.

**Outcome:** MVP live; one full flow works in production.

---

## Dependency order

```
Day 1 (foundation)
  → Day 2 (auth)
  → Day 3 (projects + upload)
  → Day 4 (jobs + queue)
  → Day 5 (ingest + analyze)
  → Day 6 (copy + captions)
  → Day 7 (clips)
  → Day 8 (thumbnails + posters)
  → Day 9 (edit suggestions)
  → Day 10 (credits)
  → Day 11 (orchestration + outputs API)
  → Day 12 (review UI + export)
  → Day 13 (polish + purchase)
  → Day 14 (test + deploy)
```

Days 6–9 can be parallelized once Day 5 is done (all depend on analyze). Day 10 (credits) can start earlier (e.g. after Day 4) and integrate with job create by Day 11.

---

*References: [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [BUILD_SPEC.md](./BUILD_SPEC.md), [ARCHITECTURE.md](./ARCHITECTURE.md).*
