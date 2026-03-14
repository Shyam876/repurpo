 # Day 5 — Ingest & Analyze Worker: Tasks for Reference

**Goal (from roadmap):** Ingest validates file and metadata; analyze produces transcript + chapters + moments.  
**Outcome:** End-to-end: upload → job → worker runs ingest + analyze; transcript and chapters/moments stored for the job.

---

## Current state (before Day 5)

- **Stack:** Next.js 14 (App Router), TypeScript, Prisma, Tailwind.
- **Auth:** NextAuth v5; `/dashboard` and `/project/*` protected; `requireAuth()` in `lib/auth-server.ts`.
- **DB:** Prisma with `User`, `Project`, `Job`, `JobOutput`, `CreditLedger` (see `BUILD_SPEC.md`).
- **Jobs & queue (Day 4 done):**
  - Redis + BullMQ set up; `lib/queue.ts` exports a `Queue` instance.
  - `POST /api/projects/[id]/job` creates a `Job` with `config` (platforms, outputTypes) and enqueues it.
  - Worker stub consumes jobs and updates `Job.status` from `queued` → `analyzing` → `completed` (no real ingest/analyze yet).
  - `GET /api/jobs/[id]` returns job status and basic fields for polling in the UI.
- **Projects & upload (Day 3 done):**
  - `POST /api/projects`, `GET /api/projects`, `GET /api/projects/[id]`, `PATCH /api/projects/[id]`.
  - `POST /api/projects/[id]/upload-url` — presigned S3 upload; project has `sourceStorageKey` when video is uploaded.
  - Dashboard lists projects; project detail page has upload UI; after upload, project shows "Video uploaded."
- **Not yet:** No real ingest stage (no duration/metadata stored); no transcription; no chapters/moments analysis; `JobOutput` not yet used for transcript/analysis.

---

## Tasks to accomplish (in order)

### 1. Confirm and extend `JobOutput` model for analysis outputs

**Goal:** Ensure `JobOutput` can store transcript, chapters, and highlight moments in a consistent way that later workers and UI can rely on.

- **Check existing schema:**
  - Confirm `JobOutput` has at least:
    - `id`
    - `jobId`
    - `outputType` (string/enum)
    - `platform` (nullable, for platform-specific outputs)
    - `payload` (JSON)
    - `userEditedPayload` (JSON, nullable)
- **Define canonical `outputType` values for Day 5:**
  - `"transcript"` — full transcript with timestamps for the job.
  - `"analysis_chapters"` — chapterized structure of the video.
  - `"analysis_moments"` — highlight/hook/key moments.
  - (Alternatively: `"analysis"` with both chapters and moments in one payload; pick one approach and document it here.)
- **Define payload shapes (contract):**
  - **Transcript payload (example):**
    ```ts
    {
      segments: Array<{
        id?: string;
        start: number; // seconds
        end: number;   // seconds
        text: string;
      }>;
      language?: string;
    }
    ```
  - **Chapters payload (example):**
    ```ts
    {
      chapters: Array<{
        id?: string;
        start: number; // seconds
        end: number;   // seconds
        title: string;
        summary?: string;
      }>;
    }
    ```
  - **Moments payload (example):**
    ```ts
    {
      moments: Array<{
        id?: string;
        start: number; // seconds
        end: number;   // seconds
        type?: string;     // e.g. "hook" | "insight" | "story" | "cta"
        label?: string;    // short label/title
        reason?: string;   // why this was picked
      }>;
    }
    ```
- **Decide on upsert strategy:**
  - For each `outputType`, either:
    - Create one `JobOutput` row and update it (upsert) when rerunning the stage, or
    - Create new rows per run and mark old ones as superseded (MVP can do simple upsert).

**Deliverable:** Documented `outputType` names and JSON shapes that both the worker and UI will use for Day 5 and later days.

**Done (Task 1):** Canonical `outputType` values and payload TypeScript types live in **`lib/job-output-types.ts`**. Prisma `JobOutput` comment updated in `prisma/schema.prisma`. Use `PLATFORM_JOB_LEVEL` (`""`) and `outputType` for upsert key `(jobId, outputType, platform)` when writing transcript, analysis_chapters, or analysis_moments.

---

### 2. Implement the Ingest stage (video validation & metadata)

**Goal:** Given a `jobId`, validate the uploaded video and record basic metadata so later steps can rely on duration and potentially other properties.

- **Responsibilities:**
  - Load `Job` by `jobId` and include its `Project`.
  - Ensure the project has a source:
    - For uploads: `project.sourceStorageKey` is set.
    - For URL-based projects (future): `project.sourceUrl` is set.
  - Download video from S3 (or stream) into a temporary file accessible to FFmpeg.
  - Use FFmpeg or a metadata library to extract:
    - `durationSeconds` (required).
    - Optionally: `width`, `height`, `codec`, `frameRate`.
  - Update `Project`:
    - Set `durationSeconds`.
    - Optionally update `status` (e.g. `"processing"`).
  - Clean up temporary files after processing.

- **Suggested function signature (worker-side):**
  ```ts
  async function runIngestStage(jobId: string): Promise<void> {
    // 1. Load job + project
    // 2. Resolve S3 key / URL
    // 3. Download or stream video
    // 4. Use FFmpeg/metadata lib to compute duration
    // 5. Update project.durationSeconds (and optional fields)
    // 6. Clean up and return
  }
  ```

- **FFmpeg notes:**
  - Command for duration (one option):
    - `ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 input.mp4`
  - Or use a Node wrapper (`fluent-ffmpeg`, `ffprobe-static`) to avoid shelling out manually.

**Deliverable:** `runIngestStage(jobId)` implemented and callable from the worker; after running it once, the associated `Project` has a non-null `durationSeconds`.

**Done (Task 2):** Implemented in `worker/stages/ingest.ts`. Uses `lib/storage.downloadToFile()` to fetch video from S3, `ffprobe` (FFmpeg) for duration, then updates `Project.durationSeconds` and `Project.status = "processing"`. Temp files are removed in `finally`. Worker in `worker/job-worker.ts` calls `runIngestStage(jobId)` after setting status to `analyzing`. Ensure **ffprobe** is on PATH when running the worker.

---

### 3. Extract audio for transcription

**Goal:** From the uploaded video, produce an audio asset (file or buffer) suitable for the transcription provider.

- **Responsibilities:**
  - Take the same video source used in ingest:
    - Reuse downloaded file, or
    - Download again if needed (MVP can favor simplicity over optimization).
  - Use FFmpeg to extract audio:
    - Output format: e.g. `wav` (`pcm_s16le`) or `mp3`.
    - Mono channel, reasonable sample rate (e.g. 16 kHz or 44.1 kHz) per provider doc.
  - Either:
    - Keep the audio as a local temp file to stream to the transcription API, or
    - Upload it to S3 and use that URL if the provider supports URL-based transcription.
  - Ensure temp files are deleted after use.

- **Suggested helper:**
  ```ts
  interface ExtractedAudio {
    audioPath: string; // temp file path on disk
    format: string;    // e.g. "wav"
  }

  async function extractAudioForTranscription(
    videoPath: string
  ): Promise<ExtractedAudio> {
    // 1. Choose temp audio path
    // 2. Run ffmpeg to extract audio
    // 3. Return { audioPath, format }
  }
  ```

**Deliverable:** `extractAudioForTranscription(videoPath)` implemented and tested locally on at least one sample video.

**Done (Task 3):** Implemented in `worker/stages/audio.ts`. Uses **ffmpeg** to extract 16 kHz mono WAV (`pcm_s16le`); returns `{ audioPath, format: "wav" }`. Temp file is in `os.tmpdir()` with a unique name; **caller must delete** the file when done (e.g. transcription stage will unlink or rm the dir). Requires **ffmpeg** on PATH.

---

### 4. Wire up transcription (Whisper / AssemblyAI) and store transcript

**Goal:** Given an audio asset, call a transcription provider, normalize the response, and store it in `JobOutput` as a `"transcript"` entry.

- **Responsibilities:**
  - Implement a small client wrapper around the chosen transcription provider:
    - **Whisper API** (OpenAI) or **AssemblyAI** (per `BUILD_SPEC.md` recommendation).
  - Expected helper:
    ```ts
    interface TranscriptSegment {
      start: number; // seconds
      end: number;   // seconds
      text: string;
    }

    interface NormalizedTranscript {
      language?: string;
      segments: TranscriptSegment[];
    }

    async function transcribeAudio(
      audioPathOrUrl: string
    ): Promise<NormalizedTranscript> {
      // 1. Upload or stream audio to provider
      // 2. Wait for transcription
      // 3. Normalize provider response into NormalizedTranscript
    }
    ```
  - Implement a stage function that:
    - Loads `Job` + `Project` for `jobId`.
    - Ensures there is a video source and/or extracted audio.
    - Calls `transcribeAudio(...)`.
    - Writes a `JobOutput` row:
      - `jobId`: the current job.
      - `outputType`: `"transcript"`.
      - `payload`: `NormalizedTranscript` JSON.
      - (Optional) Upsert by `(jobId, outputType)` if you want idempotency.

- **Suggested stage function:**
  ```ts
  async function runTranscriptionStage(jobId: string): Promise<void> {
    // 1. Load job + project
    // 2. Resolve/download video, extract audio
    // 3. Call transcribeAudio(...)
    // 4. Upsert JobOutput with outputType "transcript"
  }
  ```

**Deliverable:** `runTranscriptionStage(jobId)` implemented; after running, there is a `JobOutput` row for this job with `outputType = "transcript"` and a normalized transcript payload.

**Done (Task 4):** Implemented with **two providers** and an env-based selector.
- **Abstraction:** `lib/transcription/types.ts` defines `TranscriptionProvider` and `NormalizedTranscript`; `lib/transcription/index.ts` exports `getTranscriptionProvider()` which reads `TRANSCRIPTION_PROVIDER` (default `whisper`).
- **Whisper:** `lib/transcription/whisper.ts` — OpenAI API, `verbose_json` with segments; requires `OPENAI_API_KEY`. Package: `openai`.
- **AssemblyAI:** `lib/transcription/assemblyai.ts` — upload file, submit transcript, poll until completed; maps `words` (ms) to segments (seconds); requires `ASSEMBLYAI_API_KEY`.
- **Stage:** `worker/stages/transcription.ts` — downloads video, extracts audio (Task 3), calls `getTranscriptionProvider().transcribe(audioPath)`, upserts `JobOutput` with `outputType = "transcript"`, cleans up temp files and audio.
- **Env:** Set `TRANSCRIPTION_PROVIDER=whisper` or `assemblyai`; set the corresponding API key. Worker calls `runTranscriptionStage(jobId)` after ingest.

---

### 5. Use LLM to generate chapters and highlight moments

**Goal:** Convert the transcript into structured chapters and highlight moments, and store them as `JobOutput` entries.

- **Responsibilities:**
  - Implement an LLM client wrapper (Claude or GPT-4 per `BUILD_SPEC.md`).
  - Design prompts that:
    - Take the transcript (or a compressed representation).
    - Ask the model to:
      - Propose chapters (start/end time + title + optional summary).
      - Propose highlight moments (start/end + label + reason).
    - Ask for **strict JSON output** matching the payload shapes defined in Task 1.
  - Implement a helper:
    ```ts
    interface AnalysisResult {
      chapters: {
        start: number;
        end: number;
        title: string;
        summary?: string;
      }[];
      moments: {
        start: number;
        end: number;
        type?: string;
        label?: string;
        reason?: string;
      }[];
    }

    async function analyzeTranscriptForStructure(
      transcript: NormalizedTranscript
    ): Promise<AnalysisResult> {
      // 1. Build prompt (possibly chunk transcript)
      // 2. Call LLM
      // 3. Parse/validate JSON
    }
    ```
  - Implement a stage that:
    - Reads the `"transcript"` `JobOutput` for the job.
    - Calls `analyzeTranscriptForStructure`.
    - Writes two `JobOutput` rows:
      - `outputType = "analysis_chapters"` with `{ chapters: [...] }`.
      - `outputType = "analysis_moments"` with `{ moments: [...] }`.
    - (Or a single `outputType = "analysis"` containing both, if preferred.)

- **Suggested stage function:**
  ```ts
  async function runAnalysisStage(jobId: string): Promise<void> {
    // 1. Load transcript JobOutput for jobId
    // 2. Call analyzeTranscriptForStructure(...)
    // 3. Upsert JobOutput rows for chapters and moments
  }
  ```

**Deliverable:** `runAnalysisStage(jobId)` implemented; after running, `JobOutput` has entries for chapters and moments that downstream workers (copy, clips, thumbnails, etc.) can consume.

**Done (Task 5):** Implemented in `lib/analysis/analyze.ts` and `worker/stages/analysis.ts`.
- **analyzeTranscriptForStructure(transcript):** Calls Claude (Anthropic) with the transcript (formatted as timestamped segments); prompt asks for strict JSON `{ chapters, moments }` matching Task 1 payload shapes. Response is parsed (supports markdown code block); returns `AnalysisResult`.
- **runAnalysisStage(jobId):** Loads `"transcript"` JobOutput for the job, calls `analyzeTranscriptForStructure`, upserts `JobOutput` for `analysis_chapters` and `analysis_moments` with `platform = ""`.
- **Env:** `ANTHROPIC_API_KEY` required. Optional: `ANTHROPIC_ANALYSIS_MODEL` (default `claude-sonnet-4-20250514`). Worker runs ingest → transcription → analysis then marks job completed.

---

### 6. Upgrade the worker pipeline to run Ingest → Transcription → Analysis

**Goal:** Replace the Day 4 stub with a real, multi-stage pipeline that runs ingest and analyze when a job is processed.

- **Responsibilities:**
  - In the BullMQ worker (e.g. `worker/job-worker.ts`):
    - Import the new stage functions:
      - `runIngestStage`
      - `runTranscriptionStage`
      - `runAnalysisStage`
    - Replace the stubbed behavior with:
      ```ts
      worker = new Worker("jobs", async (bullJob) => {
        const { jobId } = bullJob.data;

        // 1. Mark job as analyzing
        await prisma.job.update({
          where: { id: jobId },
          data: {
            status: "analyzing",
            startedAt: new Date(),
            errorMessage: null,
          },
        });

        try {
          await runIngestStage(jobId);
          await runTranscriptionStage(jobId);
          await runAnalysisStage(jobId);

          await prisma.job.update({
            where: { id: jobId },
            data: {
              status: "completed", // or "analyzed" if you want more granularity
              completedAt: new Date(),
            },
          });
        } catch (err) {
          // Log error, set failed status
          await prisma.job.update({
            where: { id: jobId },
            data: {
              status: "failed",
              errorMessage: (err as Error).message?.slice(0, 1000) ?? "Unknown error",
            },
          });
          throw err;
        }
      }, { connection });
      ```
  - Configure retries in BullMQ so transient errors (e.g. network) are retried a few times.
  - Ensure the worker process reads `REDIS_URL`, DB URL, and provider keys from `.env`.

**Deliverable:** When a job is enqueued, the worker actually runs ingest + analyze and updates job status appropriately (`queued` → `analyzing` → `completed` or `failed`).

**Done (Task 6):** Pipeline was already wired in Task 5. Completed Task 6 by: (1) Wrapping ingest → transcription → analysis in a **try/catch** in `worker/job-worker.ts` — on error, job is updated to `status: "failed"` and `errorMessage` (first 1000 chars), then the error is rethrown so BullMQ records the failure. (2) **Retries** configured in `lib/queue.ts`: `defaultJobOptions` set to `attempts: 3`, exponential backoff (2s base), plus removeOnComplete/removeOnFail for queue hygiene. Worker runs with `concurrency: 1` so one job at a time.

---

### 7. Sanity-check the end-to-end flow via existing frontend

**Goal:** Use the Day 3–4 UI to confirm that Day 5 functionality works and that data is stored as expected.

- **Manual test flow:**
  1. **Start services:**
     - Run Postgres, Redis, S3 (or compatible), and the worker process.
     - Run the Next.js app (`npm run dev`).
  2. **Upload and create job:**
     - Sign in.
     - Go to `/dashboard`.
     - Create a new project and upload a test video.
     - After upload, configure a job (pick any platforms/outputTypes) and create it.
  3. **Observe job status:**
     - Navigate to `/project/[id]/job/[jobId]`.
     - Polling should show:
       - `queued` → `analyzing` → `completed` (or `failed` if something goes wrong).
  4. **Verify outputs in DB:**
     - Use DB client or Prisma Studio to check:
       - `project.durationSeconds` is populated.
       - `JobOutput` has:
         - A `"transcript"` row with segments.
         - `"analysis_chapters"` and `"analysis_moments"` rows with structured JSON.
  5. **Edge cases to check:**
     - Unsupported or very short video: ensure worker fails gracefully and sets `status = "failed"` with an error message.
     - Network failure to transcription/LLM: confirm retries and eventual failure handling.

**Deliverable:** Manual smoke-test notes and any bugs identified to be fixed before moving to Day 6 (copy & captions).

**Done (Task 7):** Added **`docs/day5_sanity_check.md`** — a checklist for: starting services, running the happy path (upload → job → status page), verifying `durationSeconds` and `JobOutput` (transcript, analysis_chapters, analysis_moments) in the DB, and optional edge-case checks (failed job, retries). Job status page shows a short “Analysis complete…” message when status is completed. Run through the checklist manually and note any issues before Day 6.

---

## Suggested implementation order for Day 5

1. Confirm/adjust `JobOutput` schema and JSON contracts (Task 1).
2. Implement `runIngestStage(jobId)` (Task 2) and test it with a sample job.
3. Implement `extractAudioForTranscription(videoPath)` (Task 3).
4. Implement transcription client + `runTranscriptionStage(jobId)` (Task 4).
5. Implement LLM analysis + `runAnalysisStage(jobId)` (Task 5).
6. Wire all three stages into the BullMQ worker pipeline (Task 6).
7. Run through the end-to-end manual flow and fix any issues (Task 7).

