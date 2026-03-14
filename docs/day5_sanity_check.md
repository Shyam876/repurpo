# Day 5 — Sanity-check checklist (Task 7)

Use this list to confirm the ingest → transcription → analysis pipeline works end-to-end before moving to Day 6.

---

## Prerequisites

- [ ] **FFmpeg installed** — The worker needs `ffprobe` and `ffmpeg`. If you see `spawn ffprobe ENOENT` even though `ffprobe -version` works in your terminal, the worker process may have a different PATH. Set in `.env`: `FFPROBE_PATH=/path/to/ffprobe` and `FFMPEG_PATH=/path/to/ffmpeg` (run `which ffprobe` and `which ffmpeg` in a terminal and use those paths, e.g. `/opt/homebrew/bin/ffprobe`). Then restart the worker.
- [ ] Postgres running, `DATABASE_URL` set
- [ ] Redis running, `REDIS_URL` set
- [ ] S3 (or compatible) configured; `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` set
- [ ] Transcription: `TRANSCRIPTION_PROVIDER` + corresponding API key (e.g. `ASSEMBLYAI_API_KEY` or `OPENAI_API_KEY`)
- [ ] Analysis: `ANTHROPIC_API_KEY` set

---

## 1. Start services

- [ ] Terminal 1: `npm run dev` (Next.js)
- [ ] Terminal 2: `npm run worker` (BullMQ worker)
- [ ] Postgres and Redis are up (and S3 reachable if not local)

---

## 2. Happy path: upload and run job

- [ ] Sign in at `/login`
- [ ] Go to `/dashboard`
- [ ] Create a new project (e.g. "Day 5 test")
- [ ] Upload a test video (short clip with speech is enough)
- [ ] After upload, use "Configure job" / "Start repurposing" and pick at least one platform and one output type
- [ ] Submit → redirect to `/project/[id]/job/[jobId]`
- [ ] Status moves: **Queued** → **Analyzing** → **Completed** (polling every 3s)
- [ ] No error message shown; "Completed" and "Completed" timestamp are filled

---

## 3. Verify data in DB

- [ ] **Use the same job that just completed:** note the `jobId` from the job status URL (`/project/.../job/[jobId]`) or from the worker terminal logs (`[jobId] Job completed`). In Prisma Studio, filter `JobOutput` by `jobId` = that value.
- [ ] **Worker must be the current one:** if you changed code, restart the worker (`Ctrl+C` then `npm run worker` again) before creating a new job; otherwise an old process may have marked the job completed without writing transcript/analysis.
- [ ] Run `npm run db:studio` (or use your DB client). Ensure it uses the same `DATABASE_URL` as the worker (same `.env`).
- [ ] **Project:** same project has `durationSeconds` set (non-null)
- [ ] **JobOutput** for this job:
  - [ ] One row with `outputType = "transcript"`, `payload` has `segments` array
  - [ ] One row with `outputType = "analysis_chapters"`, `payload` has `chapters` array
  - [ ] One row with `outputType = "analysis_moments"`, `payload` has `moments` array

---

## 4. Edge cases (optional)

- [ ] **Failed job:** Use an invalid or unsupported file (or temporarily break env); confirm status becomes **Failed** and `errorMessage` is shown on the job page and stored in DB
- [ ] **Retries:** If possible, simulate a transient failure (e.g. disconnect network briefly); confirm job retries (up to 3 attempts with backoff) then either completes or fails

---

## Notes / bugs

_Use this space to record any issues or follow-ups._

- 

---

*Ref: [day5_tasks.md](./day5_tasks.md) Task 7.*
