# Day 4 — Job creation & queue: Tasks for Reference

**Goal (from roadmap):** Create job with config, enqueue to BullMQ, worker stub.

**Outcome:** Creating a job enqueues it; worker runs and updates status; frontend shows "processing" then "completed" (stub).

---

## Current state (before Day 4)

- **Stack:** Next.js 14 (App Router), TypeScript, Prisma, Tailwind.
- **Auth:** NextAuth v5; `/dashboard` and `/project/*` protected; `requireAuth()` in `lib/auth-server.ts`.
- **DB:** Prisma with `User`, `Project`, `Job`, `JobOutput`, `CreditLedger`. `Job` model already has: `projectId`, `status`, `config` (Json), `creditsReserved`, `creditsDeducted`, `errorMessage`, `startedAt`, `completedAt`, timestamps.
- **Projects & upload (Day 3 done):**
  - `POST /api/projects`, `GET /api/projects`, `GET /api/projects/[id]`, `PATCH /api/projects/[id]`.
  - `POST /api/projects/[id]/upload-url` — presigned S3 upload; project has `sourceStorageKey` when video is uploaded.
  - Dashboard lists projects; project detail page has upload UI; after upload, project shows "Video uploaded."
- **Not yet:** No BullMQ/Redis; no job creation API; no worker; no job config form or job status page.

---

## Tasks to accomplish (in order)

### 1. Redis & BullMQ setup

**Goal:** Add queue dependencies and a shared queue helper so the API can enqueue jobs and a worker can process them.

**Dependencies to add:**

- `bullmq`
- `ioredis` (or `redis`; BullMQ examples typically use `ioredis`)

**Env:**

- Ensure `REDIS_URL` is set (e.g. `redis://localhost:6379` or Upstash URL). Document in `.env.example` if not already.

**Queue helper: `lib/queue.ts`**

- Create and export a **queue** instance, e.g. `jobsQueue`:
  - `new Queue("jobs", { connection: { ... from REDIS_URL } })`.
- Define the job **data shape** used when adding jobs, e.g. `{ jobId: string }`.
- Optionally export a typed job name constant (e.g. `"processJob"`) for consistency between API and worker.

**Notes:**

- If `REDIS_URL` is missing, the app can skip creating the queue (or throw in dev) so that the rest of the app still runs without Redis during setup.

---

### 2. Job creation API — `POST /api/projects/[id]/job`

**Goal:** Allow the frontend to create a job for a project (with platforms and output types) and enqueue it to BullMQ.

**Route:** `app/api/projects/[id]/job/route.ts`

**Auth:** Required. Use `requireAuth()` to get `session.user.id`.

**Request body (JSON):**

- `platforms: string[]` — e.g. `["youtube", "tiktok", "instagram_reels", "linkedin"]`.
- `outputTypes: string[]` — e.g. `["transcript", "copy", "captions", "clips", "thumbnails", "posters", "edit_suggestions"]`.

**Validation:** Use Zod or manual checks: arrays of strings; optionally restrict to known platform/output-type enums.

**Logic:**

1. Load project by `params.id` and ensure `project.userId === session.user.id`; return 404 if not found or not owned.
2. Ensure project has a source (e.g. `project.sourceStorageKey` set for uploads); return 400 if not ready for a job.
3. Create a `Job` in Prisma:
  - `projectId`, `status: "queued"`, `config: { platforms, outputTypes }`, `creditsReserved: 0`, `creditsDeducted: 0` (credits in Day 10).
4. Enqueue to BullMQ: `jobsQueue.add("processJob", { jobId: job.id })`.
5. Return JSON: `{ jobId: job.id }` (and optionally the full job).

**Error handling:** 400 if body invalid or project has no source; 404 if project missing/unauthorized; 500 if queue add fails (e.g. Redis down).

---

### 3. Worker stub (BullMQ Worker)

**Goal:** A separate Node process that consumes jobs from the queue and updates job status (no real work yet).

**File:** e.g. `worker/job-worker.ts` or `scripts/job-worker.ts`.

**Setup:**

- Use `Worker` from BullMQ with the same queue name and connection (from `REDIS_URL`) as in `lib/queue.ts`.
- Worker process must be run separately: `npx ts-node worker/job-worker.ts` or compile and run with Node.

**Stub behavior:**

1. On job: read `{ jobId }` from `bullJob.data`.
2. Update job in DB: `status: "analyzing"`, `startedAt: new Date()`.
3. (Optional) Simulate work: `await new Promise((r) => setTimeout(r, 2000));`.
4. Update job: `status: "completed"`, `completedAt: new Date()`.

**Notes:**

- Worker needs Prisma client and Redis connection; can import `lib/db` and reuse queue connection config from `lib/queue.ts` or duplicate for the worker entrypoint.
- Document in README how to run the worker locally (and that Redis must be running).

---

### 4. Job status API — `GET /api/jobs/[id]`

**Goal:** Let the frontend (and job status page) fetch a single job’s status and basic info.

**Route:** `app/api/jobs/[id]/route.ts`

**Auth:** Required. Use `requireAuth()`. Ensure the job belongs to a project owned by the current user (e.g. load job with `project` relation, then check `project.userId === session.user.id`). Return 404 if not found or unauthorized.

**Response:** JSON with job fields: `id`, `projectId`, `status`, `config`, `startedAt`, `completedAt`, `errorMessage`, etc. Optionally include project summary or latest outputs; for Day 4, job alone is enough.

---

### 5. Project detail: job config form + create job

**Goal:** After a video is uploaded, show a form to choose platforms and output types, then create the job and redirect to the job status page.

**Where:** `app/project/[id]/page.tsx` and/or a new client component (e.g. `JobConfigForm.tsx`).

**Behavior:**

- When `project.sourceStorageKey` is set (video uploaded), show a **"Configure job"** or **"Start repurposing"** section.
- **Platforms:** Checkboxes (or multi-select) for e.g. `youtube`, `tiktok`, `instagram_reels`, `linkedin`.
- **Output types:** Checkboxes for e.g. `transcript`, `copy`, `captions`, `clips`, `thumbnails`, `posters`, `edit_suggestions`.
- Submit: `POST /api/projects/[projectId]/job` with body `{ platforms: [...], outputTypes: [...] }`.
- On success: redirect to `/project/[id]/job/[jobId]` (using the `jobId` from the response).

**Validation:** At least one platform and one output type (or per your product rules). Show errors if the API returns 400.

---

### 6. Job status page + polling

**Goal:** A page that shows the current job status and updates until the job is completed or failed.

**Route:** `app/project/[id]/job/[jobId]/page.tsx`

**Server:** Auth via `auth()`; load job (with project) and ensure `project.userId === session.user.id`; 404 otherwise. Render initial status and timestamps.

**Client:** Optional polling component:

- `useEffect` + `setInterval` (or a small hook) to `fetch("/api/jobs/[jobId]")` every 2–3 seconds.
- Update displayed status; stop polling when `status` is `completed` or `failed`.
- Show simple labels: "Queued" → "Analyzing" → "Completed" (or "Generating" if you add that in the worker later). Optionally show a spinner or progress text while not completed.

**UI:** Clear status text, `startedAt` / `completedAt` if present, and a link back to project or dashboard.

---

## Suggested order to implement Day 4


| #   | Task                                                   | Notes                                                      |
| --- | ------------------------------------------------------ | ---------------------------------------------------------- |
| 1   | Redis & BullMQ: install deps, env, `lib/queue.ts`      | Required before API and worker.                            |
| 2   | `POST /api/projects/[id]/job`                          | Create job, enqueue; validates project and body.           |
| 3   | Worker stub: `worker/job-worker.ts`                    | So jobs actually move from queued → analyzing → completed. |
| 4   | `GET /api/jobs/[id]`                                   | Needed for status page and polling.                        |
| 5   | Project detail: job config form + redirect to job page | After upload, user can start a job.                        |
| 6   | Job status page + polling                              | User sees "processing" then "completed".                   |


---

## References

- Roadmap: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md) (Day 4 — Job creation & queue).
- Build spec: [BUILD_SPEC.md](./BUILD_SPEC.md) (Project and job management, workers).
- MVP scope: [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md).

