# Jobs and worker flow

How jobs get from the app to the worker and how to troubleshoot when the worker never receives them.

---

## 1. Flow overview

```
User (browser)                    Next.js API                      Redis                      Worker (terminal)
       |                                |                             |                                |
       |  POST /api/projects/[id]/job   |                             |                                |
       |  (platforms, outputTypes)      |                             |                                |
       |------------------------------->|                             |                                |
       |                                |  prisma.job.create          |                                |
       |                                |  (status: "queued")         |                                |
       |                                |                             |                                |
       |                                |  jobsQueue.add("processJob", { jobId })                       |
       |                                |----------------------------->|                                |
       |                                |  [queue] logs Redis host     |  bull:jobs:... keys             |
       |                                |  [api] logs "Job X enqueued" |                                |
       |                                |                             |                                |
       |  201 { jobId }                 |                             |     Worker fetches from "jobs"  |
       |<-------------------------------|                             |<-------------------------------|
       |                                |                             |     [jobId] Job received        |
       |  redirect to /project/.../job/[id]                            |                                |
       |                                |                             |     ingest → transcribe → ...   |
```

- **Same Redis required:** The API and the worker must use the **same** `REDIS_URL` in `.env`. If the app uses one Redis (e.g. cloud) and the worker another (e.g. local), jobs will never be seen by the worker.
- **Queue name:** Both use the queue name `"jobs"` (in `lib/queue.ts` and `worker/job-worker.ts`).
- **One-time processing:** Each job is processed once. The worker does not re-run jobs that are already completed or failed.

---

## 2. What to check when the worker shows no logs

### Step 0: Compare Redis between app and worker (no job needed)

1. Start the worker: `npm run worker`. Note the line: `Redis: **<host>**`.
2. In the browser, open: **http://localhost:3000/api/debug/queue**
3. In the JSON response, check **redisHost**. It must be **identical** to the worker’s Redis host (e.g. both `localhost` or both `127.0.0.1`).
4. In the **Next.js** terminal you should see: `[debug/queue] REDIS_URL present: true | host: <host> | ...`
5. If the app’s `redisHost` and the worker’s `Redis: <host>` differ, set the same `REDIS_URL` in `.env` (e.g. `redis://localhost:6379`) and restart **both** `npm run dev` and `npm run worker`.

### Step 1: Confirm the worker is connected to Redis

When you run `npm run worker`, you should see (in order):

1. `[repurpo worker] Starting...`
2. `[repurpo worker] Queue: "jobs", Redis: <host>. Ensure the app uses the same REDIS_URL...`
3. `[repurpo worker] Redis connection ready. Waiting for jobs (queue: "jobs").`

If you never see (3), the worker is not connected to Redis. Check:

- `REDIS_URL` in `.env` (e.g. `redis://localhost:6379`).
- Redis is running (`redis-cli ping` → `PONG`).

### Step 2: Confirm the app is enqueueing jobs

When you create a job from the project page (Start repurposing job), the **Next.js** terminal (where you run `npm run dev`) should show:

1. On first job creation: `[queue] Jobs queue connected to Redis: <host>`
2. For each job: `[api] Job <id> enqueued (Redis: <host>, BullMQ id: ...). Worker should log "..."`

If you never see (2):

- The request may be failing (check browser network tab for 500 or 4xx).
- `REDIS_URL` might be missing in the Next.js process (e.g. wrong `.env` or not loaded). Restart `npm run dev` after changing `.env`.

### Step 3: Redis host must match

Compare the Redis host in the two logs:

- Next.js: `[queue] Jobs queue connected to Redis: **X**` and `[api] Job ... (Redis: **X** ...)`.
- Worker: `[repurpo worker] Queue: "jobs", Redis: **Y**`.

If **X** and **Y** differ (e.g. `localhost` vs `127.0.0.1`, or different hosts), jobs go to one Redis and the worker listens on another. Set the same `REDIS_URL` for both (same `.env` at project root) and restart both processes.

### Step 4: Create a new job

Old jobs are not retried. After fixing Redis and restarting the worker, create a **new** job from the project page. You should then see:

- Next.js: `[api] Job <id> enqueued ...`
- Worker: `[<id>] Job received, starting pipeline...`

---

## 3. Files involved

| Role | File | What it does |
|------|------|--------------|
| Queue (app) | `lib/queue.ts` | Creates BullMQ `Queue` with `REDIS_URL`; exports `jobsQueue`, `JOB_NAME_PROCESS` ("processJob"). |
| Enqueue | `app/api/projects/[id]/job/route.ts` | Creates job in DB, calls `jobsQueue.add(JOB_NAME_PROCESS, { jobId })`, logs Redis host and BullMQ job id. |
| Worker | `worker/job-worker.ts` | Creates BullMQ `Worker` for queue `"jobs"` with same Redis (via IORedis + `REDIS_URL`), processes job by `jobId`. |
| UI | `app/project/[id]/JobConfigForm.tsx` | POST to `/api/projects/[id]/job`, then redirects to job status page. |

---

## 4. Environment

- **App (Next.js):** Loads `.env` from project root. Needs `REDIS_URL` for job creation.
- **Worker:** Loads `.env` via `dotenv/config` when run as `npm run worker`. Needs `REDIS_URL`, `DATABASE_URL`, S3 vars, FFmpeg, etc.

Use a single `.env` at the project root and run both from that directory so both see the same `REDIS_URL`.
