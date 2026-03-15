# Day 6 — Copy & Captions Workers: Tasks for Reference

**Goal (from roadmap):** Titles/descriptions/tags and SRT captions generated and stored.  
**Outcome:** Job has copy (titles, descriptions, tags) and main-video captions (SRT) in outputs.

---

## Current state (before Day 6)

- **Day 5 done:** Ingest → Transcription → Analysis pipeline runs in the worker; `JobOutput` stores `transcript`, `analysis_chapters`, `analysis_moments`.
- **Job config:** `Job.config` is `{ platforms: string[], outputTypes: string[] }`. Allowed platforms: `youtube`, `tiktok`, `instagram_reels`, `linkedin`. Allowed output types include `copy` and `captions`.
- **Worker:** `worker/job-worker.ts` runs ingest, transcription, analysis, then sets job to `completed`. It does not yet read `job.config` to conditionally run stages.
- **Storage:** `lib/storage.ts` has `getUploadUrl` (presigned PUT) and `downloadToFile`; no server-side upload (e.g. worker uploading SRT buffer to S3) yet.
- **LLM:** `lib/analysis/analyze.ts` uses Claude for chapters/moments; same pattern can be reused for copy generation.

---

## Tasks to accomplish (in order)

### 1. Define copy and captions payload types in `lib/job-output-types.ts`

**Goal:** Single source of truth for copy and captions payload shapes so the worker and API/UI can rely on them.

- **Copy (per-platform):**
  - Use one `JobOutput` row per platform for copy: `(jobId, outputType: "copy", platform: "youtube" | "tiktok" | ...)`.
  - **Payload shape (example):**
    ```ts
    {
      titles: string[];           // 3–5 variants
      descriptionLong?: string;   // e.g. YouTube
      descriptionShort?: string;  // e.g. social post
      tags?: string[];            // YouTube tags, keywords
      hashtags?: string[];        // Instagram/TikTok/LinkedIn
    }
    ```
  - Add TypeScript interfaces: `CopyPayload`, and extend `JobOutputPayload` union for `OUTPUT_TYPE_COPY` and `OUTPUT_TYPE_CAPTIONS`.
- **Captions (main video):**
  - Single row per job: `(jobId, outputType: "captions", platform: "")`.
  - **Payload shape:** Store S3 reference only; API can sign when serving.
    ```ts
    {
      srtStorageKey: string;  // S3 key, e.g. "jobs/{jobId}/outputs/captions/main.srt"
    }
    ```
  - Add `CaptionsPayload` interface.

**Deliverable:** `lib/job-output-types.ts` updated with `CopyPayload`, `CaptionsPayload`, and union types; no `unknown` for copy/captions in `JobOutputPayload`.

**Done (Task 1):** `CopyPayload` and `CaptionsPayload` added in `lib/job-output-types.ts`; `JobOutputPayload` union updated.

---

### 2. Add S3 upload from server/worker in `lib/storage.ts`

**Goal:** Worker must upload generated SRT (and later other assets) to S3; presigned URLs are for client uploads only.

- Add a function such as:
  ```ts
  export async function uploadBuffer(options: {
    key: string;
    body: Buffer | Uint8Array | string;
    contentType?: string;
    bucket?: string;
  }): Promise<void>
  ```
  Use `PutObjectCommand` with the existing S3 client; retry on transient errors (reuse `withRetry` if applicable).
- Document the key convention for job outputs, e.g. `jobs/{jobId}/outputs/captions/main.srt` for main-video SRT.

**Deliverable:** `uploadBuffer` (or equivalent) in `lib/storage.ts`; worker can upload SRT content to a stable key.

**Done (Task 2):** `uploadBuffer()` and `getDownloadUrl()` added in `lib/storage.ts`.

---

### 3. Implement SRT generation from transcript

**Goal:** Convert transcript segments into standard SRT format so it can be stored and served.

- **SRT format:** Sequence of blocks: index (1-based), `HH:MM:SS,mmm --> HH:MM:SS,mmm`, text line(s), blank line. Use comma for decimal in timestamps; escape text as needed (e.g. newlines in segment text → single line or split into multiple subtitle lines per segment).
- **Helper (e.g. in `lib/captions/srt.ts` or `worker/stages/captions.ts`):**
  ```ts
  function transcriptToSrt(segments: TranscriptSegment[]): string
  ```
  Input: array of `{ start, end, text }` (seconds). Output: full SRT file content as string (UTF-8).
- **Edge cases:** Empty segments list → empty or minimal valid SRT; very long segment text → consider splitting or truncating per platform rules (can be simplified for MVP).

**Deliverable:** `transcriptToSrt(segments)` implemented and unit-testable; used by captions stage.

**Done (Task 3):** `lib/captions/srt.ts` with `transcriptToSrt()`; used by captions stage.

---

### 4. Implement Copy worker stage

**Goal:** For each platform in the job's config, generate titles, descriptions, tags/hashtags via LLM and store in `JobOutput`.

- **Responsibilities:**
  - Load `Job` by `jobId` with `config` (platforms, outputTypes). If `outputTypes` does not include `"copy"`, skip (return early).
  - Load transcript and analysis (chapters, optionally moments) from `JobOutput` (same as analysis stage).
  - For each platform in `config.platforms`, call an LLM helper to generate copy tailored to that platform (tone, length, hashtags vs tags, etc.).
  - Upsert one `JobOutput` per platform: `outputType: "copy"`, `platform: <platform>`, `payload: CopyPayload`.
- **LLM helper (e.g. in `lib/copy/generate.ts` or `lib/analysis/`):**
  - Input: transcript (or summary), chapters, platform id.
  - Output: `CopyPayload` (titles, descriptionLong, descriptionShort, tags, hashtags as appropriate for platform).
  - Use same LLM as analysis (Claude); structured output (JSON) with clear prompt and schema.
- **Platform-specific rules:** Document or encode in prompt: e.g. YouTube title length, Instagram hashtag count, LinkedIn professional tone.

**Deliverable:** `runCopyStage(jobId)` in `worker/stages/copy.ts`; after run, job has one `JobOutput` per selected platform with `outputType: "copy"` and valid `CopyPayload`.

**Done (Task 4):** `lib/copy/generate.ts` (generateCopyForPlatform) and `worker/stages/copy.ts` (runCopyStage).

---

### 5. Implement Captions worker stage

**Goal:** Generate full-video SRT from transcript, upload to S3, and save reference in `JobOutput`.

- **Responsibilities:**
  - Load `Job` by `jobId`; if `outputTypes` does not include `"captions"`, skip.
  - Load transcript `JobOutput` for the job.
  - Call `transcriptToSrt(segments)` to get SRT string.
  - Upload SRT to S3 with a stable key, e.g. `jobs/{jobId}/outputs/captions/main.srt`, using `uploadBuffer` from Task 2; `Content-Type: text/plain` or `application/x-subrip`.
  - Upsert `JobOutput`: `outputType: "captions"`, `platform: ""`, `payload: { srtStorageKey }`.
- **Error handling:** If transcript missing, throw clear error; if upload fails, fail the stage (job can retry).

**Deliverable:** `runCaptionsStage(jobId)` in `worker/stages/captions.ts`; after run, job has one `JobOutput` with `outputType: "captions"` and payload containing `srtStorageKey`.

**Done (Task 5):** `worker/stages/captions.ts` with `runCaptionsStage()`; SRT key `jobs/{jobId}/outputs/captions/main.srt`.

---

### 6. Wire copy and captions into the job worker pipeline

**Goal:** After analysis, run copy and captions when requested by job config; then mark job completed.

- In `worker/job-worker.ts`:
  - After `runAnalysisStage`, read `job.config` (platforms, outputTypes).
  - If `outputTypes` includes `"copy"`, call `runCopyStage(jobId)`.
  - If `outputTypes` includes `"captions"`, call `runCaptionsStage(jobId)`.
  - Keep current status flow: job stays in `analyzing` until all stages (ingest, transcribe, analyze, copy if selected, captions if selected) complete, then set to `completed`.
- **Order:** Run copy then captions in sequence (simplest); both only depend on transcript/analysis. No need for parallelization in MVP.
- **Failure:** If copy or captions stage throws, job should be marked `failed` (existing catch block already does this).

**Deliverable:** Worker runs copy and captions stages when selected; end-to-end: upload → job with copy + captions selected → worker produces transcript, chapters/moments, copy per platform, and main-video SRT in outputs.

**Done (Task 6):** `worker/job-worker.ts` calls `runCopyStage(jobId)` and `runCaptionsStage(jobId)` after analysis.

---

### 7. (Optional) Expose captions download in API

**Goal:** So the UI or user can download the SRT; not strictly required for "Day 6 outcome" but useful for sanity check.

- **Option A:** `GET /api/jobs/[id]/outputs` already returns outputs; ensure captions payload includes `srtStorageKey`. Add a dedicated endpoint that returns a signed URL for that key, e.g. `GET /api/jobs/[id]/outputs/captions/download` → redirect or JSON `{ url }`.
- **Option B:** In `GET /api/jobs/[id]/outputs`, for type `captions`, include a signed URL for `srtStorageKey` (e.g. `srtUrl` valid for 15–60 minutes) so the frontend can show "Download SRT".
- Document which approach is used so Day 12 review UI can add a "Download captions" button.

**Deliverable:** Either a download endpoint or signed URL in outputs response for captions SRT; documented for frontend.

**Done (Task 7):** `GET /api/jobs/[id]/outputs` returns `copy` (per platform) and `captions` with `srtUrl` (signed, 1h); `getDownloadUrl()` in `lib/storage.ts`.

---

## Summary checklist

| # | Task | Deliverable |
|---|------|-------------|
| 1 | Copy & captions payload types | `job-output-types.ts` updated with `CopyPayload`, `CaptionsPayload` |
| 2 | S3 upload from worker | `uploadBuffer()` in `lib/storage.ts` |
| 3 | SRT generation | `transcriptToSrt()` used by captions stage |
| 4 | Copy worker stage | `runCopyStage(jobId)` in `worker/stages/copy.ts` |
| 5 | Captions worker stage | `runCaptionsStage(jobId)` in `worker/stages/captions.ts` |
| 6 | Wire into pipeline | Worker calls copy/captions when in `job.config.outputTypes` |
| 7 | (Optional) Captions download | Signed URL or download endpoint for SRT |

---

## Dependencies

- **Day 5:** Transcript and analysis_chapters / analysis_moments must exist; worker and `JobOutput` patterns are in place.
- **Env:** Same as Day 5 (Redis, DB, S3, OpenAI/AssemblyAI for transcript). Copy stage needs LLM (e.g. `ANTHROPIC_API_KEY` or existing Claude config from analysis).
- **Job config:** `platforms` and `outputTypes` are already validated in `POST /api/projects/[id]/job`; worker just needs to read them.

---

*References: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md), [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [day5_tasks.md](./day5_tasks.md).*
