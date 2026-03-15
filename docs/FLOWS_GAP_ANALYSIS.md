# Flow & gap analysis (post–recent changes)

Analysis of all changes related to: prepareFrames retries, one upload per project, Refresh/Load more, no re-upload, and output dependency mapping. The goal is to confirm flows are consistent and to list remaining gaps.

---

## 1. Upload → prepareFrames flow

| Step | Implementation | Status |
|------|----------------|--------|
| User uploads file | Presigned PUT → `upload-complete` with `storageKey` | ✅ |
| upload-complete | Verifies object in S3 (HeadObject), sets `sourceStorageKey`, `candidateFramesStatus: "pending"`, `candidateFramesError: null` | ✅ |
| Enqueue prepareFrames | `jobsQueue.add(JOB_NAME_PREPARE_FRAMES, { projectId })` (no `append`) | ✅ |
| Worker | Up to 5 attempts; on last failure sets `candidateFramesStatus: "failed"`, `candidateFramesError: message` | ✅ |
| Success | Stage sets `candidateFramesStatus: "ready"`, `candidateFrames` populated | ✅ |
| Frontend | JobConfigForm fetches candidate-frames when user checks thumbnails/posters; shows "Analysing video and preparing frames…" when `status === "pending"`; polls every 2s until status changes | ✅ |

**Gaps:**

- **G1 – Queue disabled at upload-complete**  
  If `jobsQueue` is null (e.g. REDIS_URL not set), upload-complete still sets `candidateFramesStatus: "pending"` but never enqueues a job. Status then stays "pending" forever and the UI shows "Analysing video…" indefinitely.  
  **Suggestion:** When queue is disabled, either do not set `candidateFramesStatus` to `"pending"`, or set it to `"failed"` with `candidateFramesError: "Job queue not configured"` so the user sees a clear message and can use Refresh when queue is fixed.

---

## 2. One upload per project / no re-upload

| Aspect | Implementation | Status |
|--------|----------------|--------|
| One video per project | Upload form hidden when `hasSource`; copy says "One video per project; to use a different video, create a new project." | ✅ |
| No re-upload | No re-upload UI or API; no cleanup of old candidate frame objects | ✅ |
| Stale frame keys in job config | Job API builds `validKeys` from current `project.candidateFrames`; any `thumbnailFrames[].storageKey` not in `validKeys` is dropped; if all dropped, `thumbnailFrames` is omitted from config | ✅ |

No further gaps identified for this flow.

---

## 3. Refresh and Load more (candidate frames)

| Step | Implementation | Status |
|------|----------------|--------|
| Refresh | Button calls `fetchCandidateFrames()` (GET candidate-frames). Shown when: frames list empty (with message), on failure (with error + Refresh), and when frames exist (next to Load more) | ✅ |
| Load more | POST `prepare-frames-more` → enqueues prepareFrames with `{ projectId, append: true }`; frontend polls until `frames.length > initialCount` or status `"failed"` or 90s timeout | ✅ |
| prepare-frames-more API | Sets `candidateFramesStatus: "pending"`, enqueues with `append: true` | ✅ |
| Append stage | Loads existing `candidateFrames`, filters new candidate times within 3s of existing, runs diversity + sharpness on rest, appends new frames with indices `startIndex .. startIndex + newCount - 1` | ✅ |

**Gaps:**

- **G2 – Load more while initial prepare is still pending**  
  If the user clicks "Load more" before the first prepareFrames has finished, we enqueue a second prepareFrames job with `append: true`. Execution order is non-deterministic: if the append job runs first, it sees `existingMeta = []` and effectively does a full run (overwrites when it writes to DB). When the initial job then runs (without append), it overwrites again. Result is correct but duplicate work and possible confusion.  
  **Suggestion:** In `prepare-frames-more` route, reject with 409 when `candidateFramesStatus === "pending"` (e.g. "Frames are still being prepared. Try again in a moment."). On the frontend, disable "Load more" when `framesStatus === "pending"`.

- **G3 – Load more when no new frames**  
  When append finds no new times (all within 3s of existing), the stage sets `candidateFrames` to `existingMeta` and status to `"ready"`. The frontend waits until `frames.length > initialCount` or 90s. So the user waits up to 90s with "Loading more…" and then sees no new frames.  
  **Suggestion:** In the polling loop, also break when `data?.status === "ready"` (and not `"pending"`), so we stop as soon as the append job completes even when count is unchanged; optionally show a short message like "No additional frames available."

---

## 4. Job create and invalid frame keys

| Step | Implementation | Status |
|------|----------------|--------|
| Job API | Reads `project.candidateFrames`, builds `validKeys`; filters `body.thumbnailFrames` to keys in `validKeys` and with correct prefix/role | ✅ |
| Prefix | `projects/${projectId}/candidate-frames/`; stage writes `projects/${projectId}/candidate-frames/${idx}.png` | ✅ Consistent |
| No frames selected | If user requests thumbnails/posters but sends no (or only invalid) frame keys, `thumbnailFrames` is undefined and job is still created; downstream stages can use fallback/auto selection if implemented | ✅ |

No additional gaps; behaviour is consistent with “one upload per project” and no re-upload.

---

## 5. Output dependency mapping

| Step | Implementation | Status |
|------|----------------|--------|
| Dependencies | `lib/job-output-dependencies.ts`: thumbnails/posters/clips → copy; captions/copy → transcript | ✅ |
| Auto-select | When user checks an output type, `handleOutputTypeChange` adds `getDependencies(type)` to `selectedOutputTypes` | ✅ |
| Labels | Each option can show "Requires: …" via `getDependencyLabels(type)` | ✅ |
| Output list | Form uses `OUTPUT_TYPE_IDS` and `OUTPUT_LABELS`; job API still uses `ALLOWED_OUTPUT_TYPES` (same set) | ✅ |

**Minor note:** Unchecking an output type does not uncheck its dependencies (e.g. uncheck Thumbnails leaves Copy checked). This matches the requirement “when that option is checked, dependencies get checked automatically” and is acceptable.

No critical gaps; optional improvement: when every dependent is unchecked, could auto-uncheck the parent (e.g. uncheck Copy only when thumbnails, posters, clips are all unchecked). Not required for current scope.

---

## 6. Frontend state and polling

| Aspect | Implementation | Status |
|--------|----------------|--------|
| Initial fetch | When `wantsThumbnailsOrPosters` and `projectId` set, one fetch; then polling only when `framesStatus === "pending"` | ✅ |
| Pending UI | "Analysing video and preparing frames…" when `framesStatus === "pending"` | ✅ |
| Failed UI | Error message + Refresh button when `framesStatus === "failed"` | ✅ |
| Empty frames | Message + Refresh when length 0 and not pending | ✅ |
| Load more disabled | When `loadingMoreFrames`, `loadingFrames`, or `isSubmitting` | ✅ |
| Refresh disabled | When `loadingFrames` or `isSubmitting` (and when frames exist) | ✅ |

**Gap:**

- **G4 – Disable Load more when pending**  
  As in G2: disable "Load more" when `framesStatus === "pending"` to avoid enqueueing append while initial prepare is in progress.

---

## 7. Summary of recommended fixes (all implemented)

| Id | Severity | Fix | Status |
|----|----------|-----|--------|
| G1 | Medium | In upload-complete: if `!jobsQueue`, set `candidateFramesStatus: "failed"` and `candidateFramesError: "Job queue not configured. Frames cannot be prepared."` | Done |
| G2 | Medium | In prepare-frames-more: if `project.candidateFramesStatus === "pending"`, return 409 with message that frames are still being prepared. | Done |
| G3 | Low | In JobConfigForm load-more loop: break when `data?.status === "ready"`; show "No additional frames available." when count did not increase. | Done |
| G4 | Low | In JobConfigForm, disable "Load more" when `framesStatus === "pending"`. | Done |

---

## 8. Flows checklist (no gaps found)

- **Upload complete** → project updated, prepareFrames enqueued (or G1 when queue disabled).
- **Prepare-frames worker** → retries 5×, updates status/error on final failure; stage sets ready/failed and candidateFrames.
- **GET candidate-frames** → returns frames + status + error; used by form and polling.
- **Prepare-frames-more** → sets pending, enqueues append; G2 suggests rejecting when already pending.
- **Job create** → validates thumbnailFrames against current candidateFrames; invalid keys filtered out.
- **Output dependencies** → auto-selection and "Requires" labels wired; job API accepts the same output types.

Implementing G1–G4 will close the identified gaps and align behaviour with the intended flows.

---

## 9. Additional flow audit (complete flow)

End-to-end check: upload → project → prepare frames → job config → job create → worker → job status page.

### 9.1 Upload and one-video-per-project

| Check | Result |
|-------|--------|
| upload-url | Does **not** reject when `project.sourceStorageKey` is already set. A client could get a presigned URL and then call upload-complete to overwrite the project’s video. |
| upload-complete | Does **not** reject when `project.sourceStorageKey` is already set. Same bypass. |
| UI | Upload form is hidden when `hasSource`; copy says one video per project. Policy is enforced in UI only. |

**Gap G5 – Enforce one upload at API**

- **Issue:** “One upload per project” is only enforced in the UI. Direct API calls to upload-url and upload-complete can replace the project’s video.
- **Fix:** In **upload-complete**, if `project.sourceStorageKey` is already set, return **409** with a message like “This project already has a video. One video per project.” In **upload-url**, optionally return **409** when `project.sourceStorageKey` is set so a client cannot even get a new presigned URL.

### 9.2 Job creation and config

| Check | Result |
|-------|--------|
| Job create with thumbnails/posters, no frames selected | Allowed; thumbnails stage falls back to extracting keyframes from video. ✅ |
| Job create while frames still pending | Allowed; user has no frame selection, so thumbnailFrames omitted; stage uses fallback. ✅ |
| Job create when candidateFramesStatus === "failed" | Allowed; user can still send valid keys from a previous successful load, or omit frames. ✅ |
| Stale thumbnailFrames keys | Job API filters against current `project.candidateFrames`. ✅ |
| Double submit (two quick clicks) | Button disabled by `isSubmitting`; if first request is slow, a second click could send another request. Optional: guard with ref to ignore duplicate in-flight submit. |

### 9.3 Worker and job status

| Check | Result |
|-------|--------|
| prepareFrames job failure (5th attempt) | Project updated with status "failed" and error; worker throws; BullMQ "failed" handler skips Job update for prepareFrames. ✅ |
| Main job failure | Job record updated to failed; project status set to "ready" so user can retry. ✅ |
| GET /api/jobs/[id] | Auth + project ownership; returns job + project. ✅ |
| Job status page | Uses project id + job id; StatusClient polls and shows outputs when completed. ✅ |

### 9.4 Redirect after job create

| Check | Result |
|-------|--------|
| Success redirect | `router.push(\`/project/${projectId}/job/${data.jobId}\`)` — path matches app route `app/project/[id]/job/[jobId]/page.tsx`. ✅ |

### 9.5 Load more when no frames yet (status null)

| Check | Result |
|-------|--------|
| Old project, never ran prepareFrames | `candidateFramesStatus` null, `candidateFrames` []. "Load more" is allowed (we only reject when status === "pending"). Append job runs with existingMeta = [], so it does a full run and populates frames. ✅ |

### 9.6 Known / out-of-scope

| Item | Note |
|------|------|
| edit_suggestions | In form and ALLOWED_OUTPUT_TYPES; no worker stage yet. Documented elsewhere; no new gap. |
| Job submit disabled while frames pending | Not required; thumbnails stage can run without user-selected frames. Optional UX: disable “Start job” when wantsThumbnailsOrPosters && framesStatus === "pending". |

---

## 10. TimeSeconds-based flow and progress (current state)

### 10.1 Prepare-frames (no S3, metadata only)
- Stage extracts at 640px, stores only `candidateFrames: [{ timeSeconds, sharpnessScore }]`; no frame upload to S3.
- Worker sets progress/step at 5%, 20%, 25%, 55%, 75%; clears on success/failure. upload-complete and prepare-frames-more set progress 0 and step "Starting…" when pending.

### 10.2 Preview and candidate-frames API
- GET candidate-frames returns frames (timeSeconds, sharpnessScore, imageUrl), status, error, progress, step. imageUrl points to preview endpoint.
- GET preview?timeSeconds=X: auth, in-memory cache (projectId:timeSeconds, 5 min), download video, extract at 640px, return PNG. Same-origin img sends cookies.

### 10.3 Job create and resolve stage
- Job API accepts thumbnailFrames as [{ timeSeconds, role }]; validates timeSeconds against project.candidateFrames.
- Resolve-thumbnail-frames stage runs before thumbnails/posters: extracts each selected frame at full resolution, uploads to jobs/{jobId}/inputs/frames/, updates job.config with storageKeys. Thumbnails/posters then run as before.

### 10.4 Progress bar UI
- Frontend shows step label, progress bar (0–100%), and percentage when status is pending; polling every 2s updates progress/step.

---

## 11. Summary of remaining gaps

| Id | Severity | Description | Recommended fix |
|----|----------|-------------|------------------|
| **G5** | Medium | One-upload-per-project is not enforced at API; upload-complete (and optionally upload-url) can overwrite existing video. | In **upload-complete**: if `project.sourceStorageKey` is already set, return **409** with message “This project already has a video. One video per project.” In **upload-url**: optionally return **409** when `project.sourceStorageKey` is set. |
| **G6** | Low | Preview API can do many concurrent video downloads when many frame images load at once. | Optional: per-project video download lock/cache or prefetch a few previews. |
