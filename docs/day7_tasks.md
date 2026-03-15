# Day 7 — Clips Worker: Tasks for Reference

**Goal (from roadmap):** Shorts/clips generated (trim, 9:16), SRT per clip, hook text.  
**Outcome:** Job has clips (video files + captions + hooks) in outputs.

---

## Current state (before Day 7)

- **Day 6 done:** Copy and captions stages run; worker has ingest → transcribe → analyze → copy → captions; job config includes `outputTypes` (e.g. `"clips"`) and `platforms`.
- **Analysis data:** `JobOutput` has `transcript`, `analysis_chapters` (start/end/title/summary), `analysis_moments` (start/end/type/label/reason).
- **Storage:** `uploadBuffer()` exists; `downloadToFile()` used by ingest/transcription. No server-side "upload from file path" yet (needed for FFmpeg clip files).
- **FFmpeg:** Ingest uses `ffprobe`; transcription uses `extractAudioForTranscription` (FFmpeg). Worker already assumes FFmpeg on PATH (or `FFPROBE_PATH` / similar).
- **Job output types:** `OUTPUT_TYPE_CLIPS` exists in `lib/job-output-types.ts` but payload is still `unknown`.

---

## Tasks to accomplish (in order)

### 1. Define clips payload types in `lib/job-output-types.ts`

- **Clips:** One `JobOutput` row per job: `(jobId, outputType: "clips", platform: "")`.
- **Payload shape:** Array of clip items, e.g.:
  - `videoStorageKey` — S3 key for the trimmed clip (e.g. `jobs/{jobId}/outputs/clips/{clipIndex}.mp4`).
  - `srtStorageKey` — S3 key for that clip's SRT (optional).
  - `hook` — optional string (LLM-generated hook text).
  - `platform` — target platform (e.g. `youtube` | `tiktok` | `instagram_reels` | `linkedin`).
  - `startTime`, `endTime` — in/out in seconds (for UI and reference).
  - Optional: `source` — e.g. `"chapter"` | `"moment"`, `label`/`title` from chapter or moment.
- Add `ClipItem` and `ClipsPayload` interfaces and include `OUTPUT_TYPE_CLIPS` in the `JobOutputPayload` union (replace `unknown`).

**Deliverable:** `job-output-types.ts` updated with `ClipItem`, `ClipsPayload`, and union type for clips.

**Done (Task 1):** `ClipItem`, `ClipsPayload` added in `lib/job-output-types.ts`; `JobOutputPayload` union updated.

---

### 2. Clip spec derivation (from chapters + moments + config)

- **Inputs:** Job's `analysis_chapters`, `analysis_moments`, `config.platforms`, and optional platform-specific max duration (e.g. 60s for Shorts/Reels/TikTok, 90–120s for LinkedIn).
- **Output:** List of "clip specs": each has `startTime`, `endTime`, `platform`, optional `source` (chapter/moment), `label`/`title`.
- **Logic (MVP):**
  - Option A: One clip per **moment** (hooks, insights, etc.), capped to max duration; assign platform from job's `platforms` (e.g. all platforms per clip, or first platform).
  - Option B: One clip per **chapter**, trimmed to max duration; or combine chapters + moments and deduplicate/merge overlapping ranges.
- **Helper:** e.g. `buildClipSpecs(chapters, moments, platforms, options?)` in `lib/clips/specs.ts` (or under `worker/stages/`) returning `ClipSpec[]` (start, end, platform, source, label).

**Deliverable:** `buildClipSpecs()` (or equivalent) that produces an array of clip specs from analysis outputs and job config.

**Done (Task 2):** `lib/clips/specs.ts` with `buildClipSpecs()`; moments first, then chapters; platform max duration (60s / 120s LinkedIn).

---

### 3. S3 upload from file path (for clip videos)

- **Goal:** FFmpeg will write clip files to temp disk; worker must upload them to S3. `uploadBuffer` is for in-memory data; clip files may be large (e.g. 10–50 MB).
- **Options:**
  - **A:** Add `uploadFile(options: { key, filePath, contentType?, bucket? })` that streams from file (e.g. `createReadStream`) into `PutObjectCommand` Body. Prefer this for larger files.
  - **B:** For MVP, read entire clip file into a `Buffer` and use existing `uploadBuffer` (simpler; acceptable if clip count and length are limited).
- Document key convention: e.g. `jobs/{jobId}/outputs/clips/{index}_{platform}.mp4` or `jobs/{jobId}/outputs/clips/{index}.mp4`.

**Deliverable:** Worker can upload a clip video file to S3 (either `uploadFile` in `lib/storage.ts` or `fs.readFile` + `uploadBuffer` with clear key convention).

**Done (Task 3):** `uploadFile({ key, filePath, contentType?, bucket? })` in `lib/storage.ts` (streaming via createReadStream). Key convention: `jobs/{jobId}/outputs/clips/{index}.mp4`.

---

### 4. SRT for a segment (in/out slice of transcript)

- **Goal:** For each clip we have `startTime`/`endTime`; need SRT that covers only that range, with timestamps shifted to start at 0.
- **Helper:** e.g. in `lib/captions/srt.ts`:  
  `transcriptSegmentsToSrtForSegment(segments, segmentStartSeconds, segmentEndSeconds): string`  
  - Filter segments overlapping `[segmentStartSeconds, segmentEndSeconds]`, trim/crop to that window, shift times so the first cue starts at 0 (or 0.0), then use existing SRT formatting.
- Reuse existing `secondsToSrtTime` and block format; ensure segment indices are 1-based and sequential.

**Deliverable:** Function that returns SRT content for a given time range of the transcript; used by the clips stage to generate per-clip SRT.

**Done (Task 4):** `transcriptSegmentsToSrtForSegment(segments, segmentStartSeconds, segmentEndSeconds)` in `lib/captions/srt.ts`; timestamps shifted to start at 0.

---

### 5. FFmpeg: trim + scale to 9:16 (or 1:1)

- **Goal:** From source video path and clip spec (start, end), produce a clip file: trimmed to [start, end], then scaled (9:16 for Shorts/Reels/TikTok, or 1:1 for LinkedIn per roadmap).
- **Implementation:** New helper (e.g. in `worker/stages/ffmpeg-clip.ts` or `lib/clips/ffmpeg.ts`):
  - Use `ffmpeg` (or `fluent-ffmpeg` / `execFile` with ffmpeg CLI). Ensure `FFMPEG_PATH` or PATH is documented like `FFPROBE_PATH`.
  - Input: source video path, `startSeconds`, `endSeconds`, `aspectRatio` (e.g. `"9:16"` | `"1:1"`).
  - Output: write to a temp file (e.g. `path.join(tempDir, `clip-${index}.mp4`)`).
  - Filter: trim (e.g. `-ss`, `-to` or `-t`), then scale/pad to exact aspect ratio (e.g. 1080x1920 for 9:16, 1080x1080 for 1:1). Handle letterboxing or crop as needed for MVP.
- **Deliverable:** Function e.g. `renderClip(options: { sourcePath, startSeconds, endSeconds, aspectRatio, outputPath }): Promise<void>`.

**Done (Task 5):** `lib/clips/ffmpeg.ts` with `renderClip()`; 9:16 (1080x1920) and 1:1 (1080x1080); scale+pad letterbox; FFMPEG_PATH supported.

---

### 6. Hook text (optional LLM per clip)

- **Goal:** Optional short "hook" line for each clip (e.g. for Reels/TikTok first line or caption).
- **Implementation:** For each clip (or batch), call LLM with context: clip's transcript slice (or chapter/moment label + summary), platform; return a single short string. Reuse existing LLM setup from `lib/copy/generate.ts` or `lib/analysis/analyze.ts`.
- **Scope:** Can be "optional" for Day 7: if time-constrained, store empty string or omit `hook` and add in a follow-up.

**Deliverable:** Either a small `generateHookForClip(transcriptSlice, platform)` (or batch) used by the clips stage, or a stub/placeholder so the payload shape is ready and hooks can be added later.

**Done (Task 6):** `lib/clips/hooks.ts` with `generateHookForClip()` stub (returns `""`); clips stage calls it; hook field in payload ready for future LLM.

---

### 7. Clips worker stage

- **Responsibilities:**
  - Load job (with `config`); if `outputTypes` does not include `"clips"`, return.
  - Load transcript, `analysis_chapters`, `analysis_moments` from `JobOutput`.
  - Get project's `sourceStorageKey`; download source video to temp dir (same pattern as ingest/transcription).
  - Call `buildClipSpecs(chapters, moments, config.platforms, …)`.
  - For each clip spec:
    - Run FFmpeg trim+scale → temp clip file.
    - Upload clip to S3 (`uploadFile` or `uploadBuffer`); record `videoStorageKey`.
    - Build SRT for segment via `transcriptSegmentsToSrtForSegment`; upload SRT with `uploadBuffer`; record `srtStorageKey`.
    - Optionally generate hook; else leave `hook` empty or omit.
  - Build `ClipsPayload` (array of `ClipItem`: videoStorageKey, srtStorageKey, hook, platform, startTime, endTime, etc.).
  - Upsert one `JobOutput`: `outputType: "clips"`, `platform: ""`, `payload: ClipsPayload`.
  - Clean up temp dir and temp files.
- **Error handling:** If transcript or analysis missing, throw; if FFmpeg or upload fails for a clip, either fail the whole stage (job retry) or skip that clip and continue (document choice). Prefer "fail stage" for MVP so the job is retried.

**Deliverable:** `runClipsStage(jobId)` in `worker/stages/clips.ts`; after run, job has one `JobOutput` with `outputType: "clips"` and valid `ClipsPayload`.

**Done (Task 7):** `worker/stages/clips.ts` with `runClipsStage()`; downloads source, builds specs, renders each clip, uploads video + SRT, upsert JobOutput; temp dir cleanup.

---

### 8. Wire clips into the job worker pipeline

- In `worker/job-worker.ts`: after `runCaptionsStage`, if `job.config.outputTypes` includes `"clips"`, call `runClipsStage(jobId)`; then set job to `completed` (existing flow).
- Same failure semantics: if `runClipsStage` throws, job is marked `failed` and error message stored.

**Deliverable:** End-to-end: job with copy + captions + clips selected → worker produces transcript, chapters/moments, copy, main captions, and clips (video + SRT + optional hook) in outputs.

**Done (Task 8):** `worker/job-worker.ts` calls `runClipsStage(jobId)` after captions when `outputTypes` includes `"clips"`.

---

### 9. (Optional) Outputs API and signed URLs for clips

- **Goal:** So the UI (e.g. Day 12 review) can show or download clip videos and SRTs.
- **Implementation:** In `GET /api/jobs/[id]/outputs`, when returning `clips` payload, map each `ClipItem` to include signed URLs for `videoStorageKey` and `srtStorageKey` (e.g. `videoUrl`, `srtUrl`) using existing `getDownloadUrl()`, same pattern as captions' `srtUrl`.

**Deliverable:** Outputs response includes clips with signed `videoUrl` and `srtUrl` per clip (or documented for when you add the review UI).

**Done (Task 9):** `GET /api/jobs/[id]/outputs` returns `clips: { clips: ClipItemWithUrls[] }` with `videoUrl` and `srtUrl` (signed, 1h) per clip.

---

## Summary checklist

| # | Task | Deliverable |
|---|------|-------------|
| 1 | Clips payload types | `ClipItem`, `ClipsPayload` in `job-output-types.ts`; union updated |
| 2 | Clip spec derivation | `buildClipSpecs(chapters, moments, platforms)` → clip specs |
| 3 | S3 upload for clip files | `uploadFile()` or read-file + `uploadBuffer`; key convention |
| 4 | SRT for segment | `transcriptSegmentsToSrtForSegment(segments, start, end)` |
| 5 | FFmpeg trim + scale | `renderClip(sourcePath, start, end, aspectRatio, outputPath)` |
| 6 | Hook text (optional) | `generateHookForClip()` or stub for later |
| 7 | Clips stage | `runClipsStage(jobId)` in `worker/stages/clips.ts` |
| 8 | Wire into pipeline | Worker calls `runClipsStage` when `outputTypes` includes `"clips"` |
| 9 | (Optional) Outputs API | Signed URLs for clip video + SRT in `GET /api/jobs/[id]/outputs` |

---

## Dependencies

- **Day 5 & 6:** Transcript, analysis_chapters, analysis_moments, and (for consistency) copy/captions patterns and storage.
- **Env:** Same as before (Redis, DB, S3, FFmpeg on PATH or `FFMPEG_PATH`/`FFPROBE_PATH`). Hook generation needs LLM (e.g. `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` if you add it).
- **Job config:** `platforms` and `outputTypes` already validated in `POST /api/projects/[id]/job`; worker only reads them.

---

## Suggested order of implementation

1. **Types and specs (1, 2)** — So the rest of the code is type-safe and you know what "one clip" means.
2. **Storage and SRT (3, 4)** — Upload and SRT segment helper; no FFmpeg yet.
3. **FFmpeg (5)** — Render one clip locally; then plug into the stage.
4. **Stage (6, 7)** — Hook (or stub) and full `runClipsStage`.
5. **Pipeline and API (8, 9)** — Wire worker and optionally outputs API.

---

*References: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md), [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [day6_tasks.md](./day6_tasks.md).*
