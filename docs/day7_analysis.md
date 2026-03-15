# Day 7 — Implementation analysis

Review of all Day 7 changes to confirm nothing was missed and to document fixes applied.

---

## Checklist vs roadmap & task doc

| Requirement | Status | Notes |
|-------------|--------|------|
| Clips payload types (ClipItem, ClipsPayload) | ✅ | `lib/job-output-types.ts`; union updated |
| buildClipSpecs from chapters + moments + platforms | ✅ | `lib/clips/specs.ts`; moments first, then chapters; 60s/120s max |
| S3 upload for clip video files | ✅ | `uploadFile()` in `lib/storage.ts` (streaming) |
| SRT for segment (shifted to 0) | ✅ | `transcriptSegmentsToSrtForSegment()` in `lib/captions/srt.ts` |
| FFmpeg trim + scale 9:16 / 1:1 | ✅ | `lib/clips/ffmpeg.ts`; letterbox; LinkedIn → 1:1 |
| Hook text (optional) | ✅ | Stub in `lib/clips/hooks.ts`; payload shape ready |
| runClipsStage | ✅ | `worker/stages/clips.ts`; download → specs → render → upload → upsert |
| Pipeline wiring | ✅ | `runClipsStage(jobId)` after captions in `worker/job-worker.ts` |
| Outputs API signed URLs | ✅ | `GET /api/jobs/[id]/outputs` returns `clips.clips[]` with `videoUrl`, `srtUrl` |
| Job create allows "clips" | ✅ | `ALLOWED_OUTPUT_TYPES` in `POST /api/projects/[id]/job` |
| UI offers clips option | ✅ | `JobConfigForm.tsx` includes "clips" / "Short clips" |
| userEditedPayload for clips | ✅ | Outputs route uses `(row.userEditedPayload ?? row.payload)` for all types |

---

## Fixes applied during analysis

### 1. **uploadFile retry (lib/storage.ts)**

- **Issue:** `Body` was a single `createReadStream(options.filePath)`. On retry, the stream was already consumed, so the second attempt would upload nothing or fail.
- **Fix:** Create the read stream inside the `withRetry` callback so each attempt gets a fresh stream.

### 2. **FFmpeg video-only sources (lib/clips/ffmpeg.ts)**

- **Issue:** `-c:a aac` fails when the source has no audio (e.g. video-only screen recording).
- **Fix:** First run with audio; on failure with "does not contain any stream" / "Output file does not contain any stream" / "Stream ... audio ... not found", retry with `-an` (no audio). Also added `-movflags +faststart` for web playback.

---

## Intentional / documented gaps (no change)

- **Hook text:** Stub returns `""`. LLM-based hooks can be added later in `lib/clips/hooks.ts`.
- **PATCH outputs for clips:** Day 11 will add `PATCH /api/jobs/[id]/outputs/[type]` for user-edited payloads; clips can be included then. Not required for Day 7.
- **.env.example:** No `.env.example` in repo; `FFMPEG_PATH` is documented in worker/stages (audio, ingest) and in `lib/clips/ffmpeg.ts` comments. Add to env docs when you create an example file.
- **Clip count / duration limits:** No hard limit on number of clips or total duration; many clips can increase run time and S3 usage. Can add limits later if needed.

---

## Edge cases covered

- **Empty moments + empty chapters:** `buildClipSpecs` returns `[]`; clips stage upserts `{ clips: [] }`.
- **Platforms empty:** Clips stage returns early (no-op).
- **outputTypes does not include "clips":** Clips stage returns early.
- **Missing transcript/chapters/moments:** Stage throws with a clear message; job marked failed.
- **No sourceStorageKey:** Stage throws; job marked failed.
- **Per-clip SRT empty:** We still upload SRT only when `srtContent` is non-empty; `srtStorageKey` can be undefined on `ClipItem`.

---

## Files touched (summary)

- `lib/job-output-types.ts` — ClipItem, ClipsPayload, union
- `lib/clips/specs.ts` — new; buildClipSpecs
- `lib/clips/ffmpeg.ts` — new; renderClip (+ no-audio fallback)
- `lib/clips/hooks.ts` — new; generateHookForClip stub
- `lib/captions/srt.ts` — transcriptSegmentsToSrtForSegment
- `lib/storage.ts` — uploadFile (and retry fix)
- `worker/stages/clips.ts` — new; runClipsStage
- `worker/job-worker.ts` — runClipsStage after captions
- `app/api/jobs/[id]/outputs/route.ts` — clips in response + signed videoUrl/srtUrl
- `docs/day7_tasks.md` — task list with “Done” notes
- `docs/day7_analysis.md` — this file

---

## Conclusion

All nine Day 7 tasks are implemented. Two issues found during review were fixed (uploadFile retry, FFmpeg no-audio). No remaining gaps for the Day 7 outcome: job has clips (video files + captions + hooks) in outputs.
