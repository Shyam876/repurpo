# Flows audit — what’s built vs what’s missing

Audit of all user and system flows through Day 8 (plus recent clip/thumbnail/posters polish). Use this to see what’s done and what’s still missing vs the 14-day roadmap.

---

## 1. Implemented flows (working end-to-end)

### 1.1 Auth

| Step | Status | Notes |
|------|--------|--------|
| Landing `/`, `/login`, `/signup` | ✅ | Google OAuth + email/password |
| Protected routes | ✅ | Middleware: `/dashboard`, `/project/*` → redirect if unauthenticated |
| Session / JWT | ✅ | `getServerSession`, `requireAuth()` in API |
| Sign out | ✅ | Dashboard |

**Gaps:** None.

---

### 1.2 Projects

| Step | Status | Notes |
|------|--------|--------|
| List projects | ✅ | Dashboard, `GET /api/projects` |
| Create project | ✅ | Dashboard, `POST /api/projects` |
| Get / update project | ✅ | `GET /api/projects/[id]`, `PATCH` (e.g. title) |

**Gaps:** None.

---

### 1.3 Upload

| Step | Status | Notes |
|------|--------|--------|
| Request presigned URL | ✅ | `POST /api/projects/[id]/upload-url` (video/* only) |
| Client PUT to S3 | ✅ | `UploadSection` |
| **Confirm upload** | ✅ | `POST /api/projects/[id]/upload-complete` — verifies object in S3 (HeadObject), then sets `project.sourceStorageKey`. So the worker never sees a source until the file is in S3. |

**Note:** `FLOWS_ANALYSIS.md` previously said `sourceStorageKey` was set when requesting the URL; that is **out of date**. It is set only in `upload-complete` after the client PUT and S3 verification.

**Gaps:** None.

---

### 1.4 Job creation

| Step | Status | Notes |
|------|--------|--------|
| Config form | ✅ | Platforms (youtube, tiktok, instagram_reels, linkedin) + output types (transcript, copy, captions, clips, thumbnails, posters, edit_suggestions) |
| Create job | ✅ | `POST /api/projects/[id]/job` — validates platforms & outputTypes, requires `project.sourceStorageKey` |
| Enqueue | ✅ | BullMQ `jobs` queue |
| Redirect | ✅ | `/project/[id]/job/[jobId]` |

**Gaps:** See “Edit suggestions” and “Platforms” below.

---

### 1.5 Worker pipeline

| Stage | Status | Reads | Writes |
|-------|--------|--------|--------|
| Ingest | ✅ | Project.sourceStorageKey → S3, ffprobe | Project.durationSeconds, status |
| Transcription | ✅ | Source video (audio extract) | JobOutput transcript |
| Analysis | ✅ | Transcript | JobOutput analysis_chapters, analysis_moments |
| Copy | ✅ (if requested) | Transcript, chapters, config.platforms | JobOutput copy per platform |
| Captions | ✅ (if requested) | Transcript | JobOutput captions, S3 main.srt |
| Clips | ✅ (if requested) | Transcript, chapters, moments, source | JobOutput clips (10–30s, subtle zoom, video + SRT per clip) |
| Thumbnails | ✅ (if requested) | Copy, source video, key frame | JobOutput thumbnails (Sharp or fal.ai if FAL_KEY set) |
| Posters | ✅ (if requested) | Copy, source video, key frame | JobOutput posters (Sharp or fal.ai + resize) |
| **Edit suggestions** | ❌ | — | — |
| Mark completed / failed | ✅ | — | Job.status, Project.status = "ready" |

**Gaps:** Edit suggestions worker (Day 9) is not implemented. If the user selects “Edit suggestions” in the form, no output is produced for it.

---

### 1.6 Job status & outputs UI

| Step | Status | Notes |
|------|--------|--------|
| Job status page | ✅ | `/project/[id]/job/[jobId]` |
| Poll status | ✅ | `GET /api/jobs/[id]` every 3s |
| Fetch outputs when completed | ✅ | `GET /api/jobs/[id]/outputs` |
| Display transcript, chapters, moments | ✅ | StatusClient |
| Display copy (per platform) | ✅ | StatusClient |
| Display captions (SRT link) | ✅ | StatusClient |
| Display clips (video + SRT links) | ✅ | StatusClient |
| Display thumbnails (images + download) | ✅ | StatusClient |
| Display posters (images + download) | ✅ | StatusClient |

**Gaps:** Edit suggestions are not returned by the outputs API and are not shown in the UI (no worker, no type in outputs response).

---

### 1.7 Outputs API

| Endpoint | Status | Notes |
|----------|--------|--------|
| `GET /api/jobs/[id]/outputs` | ✅ | Returns transcript, analysis_chapters, analysis_moments, copy, captions (with srtUrl), clips (with videoUrl, srtUrl), thumbnails (with imageUrl), posters (with imageUrl). Uses `userEditedPayload ?? payload`. |

**Gaps:**

- `PATCH /api/jobs/[id]/outputs/[type]` (save user edits) — **not implemented** (Day 11).
- `GET /api/jobs/[id]/export` (ZIP or list of links) — **not implemented** (Day 12).

---

## 2. Inconsistencies and small gaps

### 2.1 “Transcript” in job config

- **Fact:** Transcript is **always** produced by the pipeline (transcription + analysis depend on it). It is not conditional on `outputTypes`.
- **Form:** User can check/uncheck “Transcript” in output types.
- **Effect:** Unchecking transcript does not stop transcription; it only affects whether the user might “expect” transcript in the kit. The API always returns transcript when the job has completed (because the worker always runs transcription).
- **Recommendation:** Either remove “Transcript” from the output-type checkboxes (treat it as always-on and only show it in the UI when present), or add a short note in the form: “Transcript is always generated; this option controls whether it’s included in your export/review.”

### 2.2 Edit suggestions in the form

- **Fact:** Worker has no edit-suggestions stage; outputs API does not include `edit_suggestions`.
- **Form:** “Edit suggestions (coming soon)” is selectable. If selected, job runs but no edit_suggestions output is created.
- **Recommendation:** Keep as “coming soon” and leave selectable (no harm), or hide it until Day 9 is implemented.

### 2.3 Platforms: Facebook & Instagram (post)

- **MVP scope:** Platform matrix includes Facebook and Instagram (post).
- **Code:** `ALLOWED_PLATFORMS` and `JobConfigForm` only list: youtube, tiktok, instagram_reels, linkedin. Posters stage has sizes/CTA for `facebook` and `instagram` but they can never be selected in the form.
- **Recommendation:** For full MVP alignment, add `facebook` and `instagram` to `ALLOWED_PLATFORMS` and to the config form’s platform list (and ensure copy/posters stages already support them — they do for posters).

---

## 3. Not yet implemented (by design, later days)

| Feature | Roadmap | Status |
|---------|---------|--------|
| Credits & pricing | Day 10 | Not implemented. No balance check on job create, no deduction, no ledger usage. |
| `GET /api/me` (with balance) | Day 10/11 | Not implemented. |
| `PATCH /api/jobs/[id]/outputs/[type]` | Day 11 | Not implemented. User edits are not persisted (only `userEditedPayload` read path exists). |
| Dedicated review page + export | Day 12 | Not implemented. Review is the current job status page; no “Download kit” / ZIP export. |
| Stripe (or mock) purchase flow | Day 13 | Not implemented. |
| Full smoke test + deploy | Day 14 | Pending. |

---

## 4. Flow diagram (current)

```
User → Login/Signup → Dashboard
       → New project → Project page
       → Upload (presigned URL → PUT → upload-complete) → sourceStorageKey set
       → Configure job (platforms, outputTypes) → POST job → Redirect to job status
       → Poll GET /api/jobs/[id] until completed/failed
       → GET /api/jobs/[id]/outputs → Show transcript, chapters, moments, copy, captions, clips, thumbnails, posters

Worker: dequeue jobId
  → analyzing → Ingest → Transcription → Analysis
  → generating → Copy → Captions → Clips → Thumbnails → Posters
  → Mark job completed (and project status = "ready")
```

---

## 5. Suggested doc updates

1. **FLOWS_ANALYSIS.md**  
   - Update “Upload flow” and “Gap (known limitation)” so that `sourceStorageKey` is set only after **upload-complete** (and S3 verification), not when requesting the URL.
2. **FLOWS_ANALYSIS.md**  
   - Update “Worker pipeline flow” to include Thumbnails and Posters; add that Edit suggestions are not implemented.
3. **FLOWS_ANALYSIS.md**  
   - Add a short “Not yet implemented” section pointing to this audit (credits, PATCH outputs, export, edit suggestions worker).

---

## 6. Summary

- **Implemented and consistent:** Auth, projects, upload (with upload-complete), job create, full worker pipeline through thumbnails/posters, job status polling, outputs API with signed URLs, StatusClient for all current output types (including thumbnails and posters). Clip duration 10–30s, subtle zoom, and optional fal.ai styled thumbnails/posters are in place.
- **Intentional gaps (later days):** Credits, PATCH outputs, export ZIP, review page, purchase flow.
- **Real gaps:** Edit suggestions worker (Day 9); PATCH and export APIs (Days 11–12).
- **Minor:** Transcript always generated vs optional in form; edit_suggestions selectable but no output; Facebook/Instagram not in platform list despite poster support.

Using this audit you can track what’s done, what’s “coming soon,” and what to implement next (e.g. Day 9 edit suggestions, Day 11 PATCH, Day 12 export, or adding facebook/instagram to platforms).
