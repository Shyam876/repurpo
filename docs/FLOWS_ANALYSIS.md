# Flows analysis (Days 1–7)

Analysis of all user and system flows built so far, and what’s missing or inconsistent.

---

## 1. Flow map

### 1.1 Auth flow

| Step | Implemented | Notes |
|------|-------------|--------|
| Landing `/` | ✅ | Links to docs, login |
| Login `/login` | ✅ | Google OAuth + credentials (email/password) |
| Signup `/signup` | ✅ | Google + email/password via `POST /api/auth/signup` |
| Protected routes | ✅ | `auth` callback: `/dashboard`, `/project/*` → redirect to `/login` if unauthenticated |
| Session | ✅ | JWT, `getServerSession` / `auth()` in API and pages |
| Sign out | ✅ | Dashboard “Sign out” |

**Gaps:** None for current scope.

---

### 1.2 Project flow

| Step | Implemented | Notes |
|------|-------------|--------|
| List projects | ✅ | Dashboard uses Prisma; `GET /api/projects` also available |
| Create project | ✅ | Dashboard server action (sourceType: `"upload"`); `POST /api/projects` supports `upload` \| `url` + optional `sourceUrl` |
| Get project | ✅ | Project page uses Prisma; `GET /api/projects/[id]` available |
| Update project (e.g. title) | ✅ | `PATCH /api/projects/[id]`; `ProjectTitleField` uses it |

**Gaps:** None.

---

### 1.3 Upload flow

| Step | Implemented | Notes |
|------|-------------|--------|
| Request presigned URL | ✅ | `POST /api/projects/[id]/upload-url` (fileName, contentType) |
| Client upload to S3 | ✅ | `UploadSection`: PUT to presigned URL |
| Confirm upload | ✅ | `POST /api/projects/[id]/upload-complete` with `storageKey` — verifies object in S3, then sets `sourceStorageKey` and `sourceType: "upload"` |
| Content-type check | ✅ | Only `video/*` accepted |

**Note:** `sourceStorageKey` is set only after the client calls upload-complete (post-PUT). Upload-complete verifies the file in S3 before setting the key.

---

### 1.4 Job creation flow

| Step | Implemented | Notes |
|------|-------------|--------|
| Config form | ✅ | `JobConfigForm`: platforms + outputTypes (including transcript, copy, captions, clips, thumbnails, posters, edit_suggestions) |
| Create job | ✅ | `POST /api/projects/[id]/job` (platforms[], outputTypes[]) |
| Validate project has source | ✅ | 400 if no `sourceStorageKey` and no `sourceUrl` |
| Enqueue to BullMQ | ✅ | `jobsQueue.add(JOB_NAME_PROCESS, { jobId })` |
| Redirect to job status | ✅ | `/project/[id]/job/[jobId]` |

**Fixed:** Job create now requires `sourceStorageKey`; returns 400 if only `sourceUrl` is set.

---

### 1.5 Worker pipeline flow

| Stage | Implemented | Reads | Writes |
|-------|-------------|--------|--------|
| Ingest | ✅ | Project.sourceStorageKey → S3 download, ffprobe | Project.durationSeconds, status |
| Transcription | ✅ | Source video, extract audio | JobOutput transcript |
| Analysis | ✅ | Transcript | JobOutput analysis_chapters, analysis_moments |
| Copy | ✅ (if outputTypes includes copy) | Transcript, chapters, config.platforms | JobOutput copy per platform |
| Captions | ✅ (if outputTypes includes captions) | Transcript | JobOutput captions, S3 main.srt |
| Clips | ✅ (if outputTypes includes clips) | Transcript, chapters, moments, source video | JobOutput clips (video + SRT per clip; 10–30s, optional zoom) |
| Thumbnails | ✅ (if outputTypes includes thumbnails) | Copy, source video, key frame | JobOutput thumbnails (Sharp or fal.ai) |
| Posters | ✅ (if outputTypes includes posters) | Copy, source video, key frame | JobOutput posters (Sharp or fal.ai) |
| Edit suggestions | ❌ | — | Not implemented (Day 9) |
| Mark completed | ✅ | — | Job.status = completed, completedAt; Project.status = ready |

**Status transitions:** Worker sets `analyzing` at start, then `generating` before copy/captions/clips/thumbnails/posters, then `completed` (or `failed`) at end.

---

### 1.6 Job status & outputs flow

| Step | Implemented | Notes |
|------|-------------|--------|
| Job status page | ✅ | `/project/[id]/job/[jobId]` with `StatusClient` |
| Poll job status | ✅ | GET /api/jobs/[id] every 3s until completed/failed |
| Fetch outputs when completed | ✅ | GET /api/jobs/[id]/outputs |
| Display transcript | ✅ | StatusClient shows segments |
| Display chapters | ✅ | StatusClient shows chapters (title, summary, time range) |
| Display moments | ✅ | StatusClient shows highlight moments |
| Display copy | ✅ | StatusClient shows copy per platform |
| Display captions (or download SRT) | ✅ | StatusClient shows Download SRT link |
| Display clips (video/SRT links) | ✅ | StatusClient shows clips with video and SRT links |
| Display thumbnails (images + download) | ✅ | StatusClient |
| Display posters (images + download) | ✅ | StatusClient |

**Fixed:** StatusClient now shows copy, captions SRT link, and clips with video/SRT links.

---

### 1.7 API coverage (Days 1–7)

| Endpoint | Implemented | Used by |
|----------|-------------|---------|
| POST /api/projects | ✅ | API clients; dashboard uses server action |
| GET /api/projects | ✅ | API clients |
| GET /api/projects/[id] | ✅ | API clients |
| PATCH /api/projects/[id] | ✅ | ProjectTitleField |
| POST /api/projects/[id]/upload-url | ✅ | UploadSection |
| POST /api/projects/[id]/job | ✅ | JobConfigForm |
| GET /api/jobs/[id] | ✅ | StatusClient (polling) |
| GET /api/jobs/[id]/outputs | ✅ | StatusClient (when completed) |

Not in scope yet (per roadmap): GET /api/me, PATCH /api/jobs/[id]/outputs/[type], GET /api/jobs/[id]/export, credits APIs. See [FLOWS_AUDIT.md](./FLOWS_AUDIT.md) for a full gap list.

---

## 2. Documentation & config gaps

| Item | Status | Recommendation |
|------|--------|----------------|
| .env.example | ❌ Missing | README says “Copy .env.example to .env” but file not in repo. Add `.env.example` with DATABASE_URL, REDIS_URL, S3_*, NEXTAUTH_*, GOOGLE_CLIENT_*, ANALYSIS_PROVIDER, ANTHROPIC_API_KEY or OPENAI_API_KEY, FFMPEG_PATH/FFPROBE_PATH, TRANSCRIPTION_*, or update README to list required vars. |
| Worker env in README | ✅ | README mentions REDIS_URL, DATABASE_URL for worker; could add S3, FFmpeg, and LLM/transcription vars. |

---

## 3. Summary: what’s missing

1. **Job create for URL-only projects**  
   Fixed. API now requires `sourceStorageKey` and returns 400 if only `sourceUrl` is set.

2. **Status page: copy, captions, clips**  
   Fixed. StatusClient shows copy per platform, captions SRT link, and clips with video/SRT links.

3. **.env.example**  
   Add the file or replace “copy .env.example” in README with an explicit list of required env vars (and mention worker-only vars like FFMPEG_PATH).

4. **Worker status "generating"** — Fixed. Worker sets status to `generating` before copy/captions/clips.

5. **Upload timing** — Fixed. `sourceStorageKey` is set only in upload-complete after S3 verification.

---

## 3b. Additional gaps addressed (follow-up)

- **Project status stuck at "processing":** Ingest set `project.status = "processing"` but it was never set back. Worker now sets `project.status = "ready"` when a job completes or fails so the project is ready for another run.
- **Thumbnails, posters (Day 8 done):** Worker now generates thumbnails and posters; form labels no longer say "(coming soon)". **Edit suggestions** remain "(coming soon)" until Day 9.
- **README worker section:** Updated to mention S3, FFmpeg, and API keys; status flow updated to include *generating*.
- **FLOWS_ANALYSIS.md:** Section 1.4 and 1.6 tables/paragraphs updated to reflect fixed gaps (URL-only block, copy/captions/clips display).

---

## 4. Flow diagram (current)

```
User → Login/Signup → Dashboard
         → New project (title) → Project page
         → Upload (presigned URL → PUT) → sourceStorageKey set
         → Configure job (platforms, outputTypes) → POST job → Redirect to job status
         → Poll GET /api/jobs/[id] until completed/failed
         → GET /api/jobs/[id]/outputs → Show transcript, chapters, moments, copy, captions, clips, thumbnails, posters

Worker: dequeue jobId
  → analyzing → Ingest → Transcription → Analysis → generating → Copy → Captions → Clips → Thumbnails → Posters
  → Mark job completed (and project status = ready)
```

---

*References: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md), [BUILD_SPEC.md](./BUILD_SPEC.md), [day5_tasks.md](./day5_tasks.md), [day6_tasks.md](./day6_tasks.md), [day7_tasks.md](./day7_tasks.md).*
