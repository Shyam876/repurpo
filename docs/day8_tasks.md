# Day 8 — Thumbnails & Posters Workers: Tasks for Reference

**Goal (from roadmap):** Thumbnail concepts and poster images generated and stored.  
**Outcome:** Job has thumbnails and posters in outputs.

---

## Current state (before Day 8)

- **Day 7 done:** Ingest → transcribe → analyze → copy → captions → clips pipeline runs; job config includes `outputTypes` (e.g. `"thumbnails"`, `"posters"`) and `platforms`.
- **Copy data:** `JobOutput` has `copy` per platform with `titles[]`, descriptions, tags, hashtags — thumbnails/posters run **after copy** so they can use titles for headline text.
- **Storage:** `uploadBuffer()`, `uploadFile()`, `getDownloadUrl()`, `downloadToFile()` exist. PNGs are small; `uploadBuffer` is sufficient for thumbnail/poster images.
- **FFmpeg:** Used for ingest (ffprobe), transcription (audio extract), clips (trim + scale). **No frame extraction yet** — need to add "extract one frame from video" for thumbnail/poster source image.
- **Image rendering:** No image library in `package.json` (no Sharp, node-canvas, or jimp). BUILD_SPEC says "templates + LLM for copy"; roadmap says "Sharp/Canvas" for text overlay.
- **Job output types:** `OUTPUT_TYPE_THUMBNAILS` and `OUTPUT_TYPE_POSTERS` exist in `lib/job-output-types.ts` but payloads are still `unknown`.
- **Outputs API:** `GET /api/jobs/[id]/outputs` does not yet fetch or return thumbnails/posters; no signed URLs for these assets.

---

## Tasks to accomplish (in order)

### 1. Define thumbnails and posters payload types in `lib/job-output-types.ts`

- **Thumbnails:** One `JobOutput` row per job: `(jobId, outputType: "thumbnails", platform: "")`.
  - **Payload shape:** Array of concepts, e.g.:
    - `imageStorageKey` — S3 key (e.g. `jobs/{jobId}/outputs/thumbnails/0.png`).
    - `headline` — text overlay used (short, punchy).
    - Optional: `variant` or `style` (e.g. `"curiosity"` | `"benefit"` | `"number"`) for UI.
  - Add `ThumbnailItem` and `ThumbnailsPayload` (e.g. `{ concepts: ThumbnailItem[] }`).
- **Posters:** One `JobOutput` row per job: `(jobId, outputType: "posters", platform: "")`.
  - **Payload shape:** Array of poster items, one per platform, e.g.:
    - `imageStorageKey` — S3 key (e.g. `jobs/{jobId}/outputs/posters/youtube.png`).
    - `platform` — e.g. `youtube` | `instagram_reels` | `linkedin`.
    - `headline` — main text (from title or LLM).
    - `cta` — optional CTA text (e.g. "Watch now", "Link in bio").
  - Add `PosterItem` and `PostersPayload` (e.g. `{ posters: PosterItem[] }`).
- Replace `unknown` for `OUTPUT_TYPE_THUMBNAILS` and `OUTPUT_TYPE_POSTERS` in `JobOutputPayload` union.

**Deliverable:** `job-output-types.ts` updated with `ThumbnailItem`, `ThumbnailsPayload`, `PosterItem`, `PostersPayload`, and union types.

**Done (Task 1):** Types added in `lib/job-output-types.ts`; `JobOutputPayload` union updated.

---

### 2. FFmpeg: extract key frame from video

- **Goal:** Produce a single image (PNG or JPEG) from the source video for use as base layer for thumbnails and posters. No existing helper; only audio extraction and clip rendering exist.
- **Decide:** First frame vs "key" frame (e.g. at 10% of duration, or at a chapter/moment timestamp). Roadmap: "extract key frame (FFmpeg) or use first frame."
- **Implementation:** New helper (e.g. in `lib/thumbnails/ffmpeg.ts` or `lib/frames/extract.ts`):
  - Use `ffmpeg` (reuse `FFMPEG_PATH` pattern from `lib/clips/ffmpeg.ts` and `worker/stages/audio.ts`).
  - Input: source video path, optional `timeSeconds` (default 0 or 10% of duration), output path.
  - FFmpeg: e.g. `-ss`, `-i`, `-vframes 1`, `-q:v 2` (or similar) to write one frame to file.
  - Output: temp file (PNG or JPEG); caller cleans up.
- **Deliverable:** Function e.g. `extractFrame(options: { sourcePath: string; timeSeconds?: number; outputPath: string }): Promise<void>`.

**Done (Task 2):** `lib/thumbnails/ffmpeg.ts` with `extractFrame()`; uses 10% of duration when available.

---

### 3. Add image library and text-overlay capability

- **Goal:** Resize/composite images and overlay text for thumbnail/poster concepts. BUILD_SPEC: "Templates + LLM for copy"; roadmap: "Sharp/Canvas."
- **Decide:** **Sharp** (resize, composite, PNG/JPEG; native deps) vs **node-canvas** (Canvas API) vs **jimp** (pure JS, slower). Sharp is the usual choice for "resize + overlay text" in Node.
- **Text overlay:** Sharp's built-in text is limited; may need to render text to a buffer (e.g. node-canvas or small SVG) then composite with Sharp, or use a simple template (e.g. headline at top/bottom).
- **Fonts:** Where to load fonts (system path vs bundled); fallback if font missing (e.g. disable text or use safe default).
- **Deliverable:** Add dependency (e.g. `sharp`); helper(s) e.g. in `lib/thumbnails/render.ts`: `renderThumbnailImage(options: { sourceImagePath, headline, outputPath, width, height })` and/or `renderPosterImage(options: { sourceImagePath, headline, cta?, outputPath, width, height })` that produce a PNG (optionally with text overlaid). Document template strategy (fixed layout + LLM strings only for MVP).

**Done (Task 3):** `sharp` added; `lib/thumbnails/render.ts` with `renderThumbnailImage()` and `renderPosterImage()`; text overlay via SVG composite.

---

### 4. Headline and CTA sourcing (reuse copy vs LLM)

- **Goal:** Thumbnails need headline variants; posters need headline + CTA per platform. Copy stage already produces `titles[]` per platform; both workers run after copy.
- **Decide:**
  - **Thumbnails:** Reuse first 3–5 titles from one platform (e.g. YouTube) as headline variants, **or** add a dedicated LLM call "generate N thumbnail headline variants (short, punchy)" from transcript/chapters.
  - **Posters:** Use one chosen title (or first title) + CTA. CTA from fixed list ("Watch now", "Link in bio", "New episode") or small LLM call "generate CTA for platform X."
- **Implementation:** If reusing copy only: in thumbnails stage, load copy for a chosen platform and slice `titles`; in posters stage, load copy per platform and use first title + optional CTA constant or LLM. If adding LLM: e.g. `lib/thumbnails/headlines.ts` or extend `lib/copy/generate.ts`; same provider as analysis (e.g. Claude), structured JSON.
- **Deliverable:** Clear contract: where headline/CTA strings come from (copy vs LLM); helper or inline logic in stages to get headlines for N thumbnail concepts and headline+CTA per platform for posters.

**Done (Task 4):** Reuse copy: thumbnails use first N titles from first available platform; posters use first title + fixed CTA per platform in stages.

---

### 5. Thumbnails worker stage

- **Responsibilities:**
  - Load job (with `config`); if `outputTypes` does not include `"thumbnails"`, return.
  - Load copy from `JobOutput` (at least one platform) for title variants; optionally load transcript/chapters if using dedicated LLM for headlines.
  - Get project's `sourceStorageKey`; download source video to temp dir (same pattern as ingest/clips).
  - Extract one key frame (Task 2) to temp image file (e.g. `frame.png`).
  - Get headline variants (Task 4) — e.g. 3–5 strings.
  - For each concept: call render helper (Task 3) with frame + headline → PNG buffer → upload to S3 via `uploadBuffer` (key e.g. `jobs/{jobId}/outputs/thumbnails/0.png`, `1.png`, …). Record `imageStorageKey` and `headline` per concept.
  - Build `ThumbnailsPayload` (array of `ThumbnailItem`).
  - Upsert one `JobOutput`: `outputType: "thumbnails"`, `platform: ""`, `payload: ThumbnailsPayload`.
  - Clean up temp dir and temp files.
- **Size:** 1280×720 for all concepts (MVP; per BUILD_SPEC / MVP scope).
- **Error handling:** If copy or frame extraction missing, throw; if render or upload fails for one concept, either fail whole stage (prefer for MVP) or skip that concept and continue (document choice).

**Deliverable:** `runThumbnailsStage(jobId)` in `worker/stages/thumbnails.ts`; after run, job has one `JobOutput` with `outputType: "thumbnails"` and valid `ThumbnailsPayload`.

**Done (Task 5):** `worker/stages/thumbnails.ts` with `runThumbnailsStage()`; 1280×720, up to 5 concepts from copy titles.

---

### 6. Posters worker stage

- **Responsibilities:**
  - Load job (with `config`); if `outputTypes` does not include `"posters"`, return.
  - Load copy from `JobOutput` per platform (for headline + optional CTA).
  - Get key frame: reuse same frame as thumbnails if both stages run (e.g. extract once and pass path, or re-extract in posters stage for simplicity).
  - **Platform → size map:** e.g. YouTube 1280×720; Instagram post 1:1 (1080×1080); Instagram story / Reels 9:16 (1080×1920); LinkedIn 1:1 or 1.91:1; document in one place (see MVP_1.0_SCOPE_REFERENCE.md).
  - For each platform in `config.platforms`: get headline (e.g. first title from copy for that platform) + CTA; render image at platform size; upload to S3 (key e.g. `jobs/{jobId}/outputs/posters/{platform}.png`); add to payload.
  - Build `PostersPayload` (array of `PosterItem`: platform, imageStorageKey, headline, cta?).
  - Upsert one `JobOutput`: `outputType: "posters"`, `platform: ""`, `payload: PostersPayload`.
  - Clean up temp files.
- **Error handling:** Same as thumbnails; prefer fail stage if any platform fails.

**Deliverable:** `runPostersStage(jobId)` in `worker/stages/posters.ts`; after run, job has one `JobOutput` with `outputType: "posters"` and valid `PostersPayload`.

**Done (Task 6):** `worker/stages/posters.ts` with `runPostersStage()`; platform size map (youtube 1280×720, instagram_reels/tiktok 1080×1920, linkedin 1080×1080, etc.).

---

### 7. Wire thumbnails and posters into the job worker pipeline

- In `worker/job-worker.ts`: after `runClipsStage`, if `job.config.outputTypes` includes `"thumbnails"`, call `runThumbnailsStage(jobId)`; if it includes `"posters"`, call `runPostersStage(jobId)`. Then set job to `completed` (existing flow).
- Order: thumbnails then posters (or vice versa; both depend only on copy and source video). Same failure semantics: if either stage throws, job is marked `failed` and error message stored.

**Deliverable:** End-to-end: job with copy + thumbnails + posters selected → worker produces copy, thumbnails (N concepts), and posters (one per platform) in outputs.

**Done (Task 7):** `worker/job-worker.ts` calls `runThumbnailsStage(jobId)` and `runPostersStage(jobId)` after clips.

---

### 8. S3 key convention and upload

- **Key convention:** Document and use consistently:
  - Thumbnails: `jobs/{jobId}/outputs/thumbnails/{index}.png`
  - Posters: `jobs/{jobId}/outputs/posters/{platform}.png`
- **Upload:** Use `uploadBuffer()` with `contentType: "image/png"` (PNGs are small; no need for `uploadFile`).

**Deliverable:** Keys used in both stages; documented in this doc or in `lib/storage.ts` comments.

**Done (Task 8):** Keys `jobs/{jobId}/outputs/thumbnails/{index}.png` and `jobs/{jobId}/outputs/posters/{platform}.png` used in stages.

---

### 9. Outputs API: thumbnails and posters with signed URLs

- **Goal:** So the UI (e.g. Day 12 review) can show or download thumbnail concepts and poster images.
- In `GET /api/jobs/[id]/outputs`: include `OUTPUT_TYPE_THUMBNAILS` and `OUTPUT_TYPE_POSTERS` in the `outputType` filter when loading `JobOutput` rows.
- Add to response type: e.g. `thumbnails?: { concepts: (ThumbnailItem & { imageUrl?: string })[] }`, `posters?: { posters: (PosterItem & { imageUrl?: string })[] }`.
- For each stored `imageStorageKey`, call `getDownloadUrl({ key, expiresInSeconds: 3600 })` and attach as `imageUrl`.

**Deliverable:** `GET /api/jobs/[id]/outputs` returns `thumbnails` and `posters` with signed `imageUrl` per asset (or documented for when review UI is added).

**Done (Task 9):** `GET /api/jobs/[id]/outputs` returns `thumbnails: { concepts: ThumbnailItemWithUrl[] }` and `posters: { posters: PosterItemWithUrl[] }` with 1h signed URLs; JobConfigForm "(coming soon)" removed for thumbnails/posters.

---

## Summary checklist

| # | Task | Deliverable |
|---|------|-------------|
| 1 | Thumbnails & posters payload types | `ThumbnailItem`, `ThumbnailsPayload`, `PosterItem`, `PostersPayload` in `job-output-types.ts`; union updated |
| 2 | FFmpeg key frame extraction | `extractFrame(sourcePath, timeSeconds?, outputPath)` |
| 3 | Image library + text overlay | Sharp (or chosen lib); `renderThumbnailImage` / `renderPosterImage` helpers |
| 4 | Headline / CTA sourcing | Reuse copy titles or LLM; contract and helpers |
| 5 | Thumbnails stage | `runThumbnailsStage(jobId)` in `worker/stages/thumbnails.ts` |
| 6 | Posters stage | `runPostersStage(jobId)` in `worker/stages/posters.ts` |
| 7 | Wire into pipeline | Worker calls thumbnails/posters stages when `outputTypes` includes them |
| 8 | S3 keys | Convention documented; used in stages |
| 9 | Outputs API | Signed URLs for thumbnail and poster images in `GET /api/jobs/[id]/outputs` |

---

## Dependencies

- **Day 5 & 6 & 7:** Transcript, analysis_chapters, copy (titles), and optionally analysis_moments. Thumbnails/posters consume copy and source video; no dependency on captions or clips.
- **Env:** Same as before (Redis, DB, S3, FFmpeg on PATH or `FFMPEG_PATH`). If you add an LLM call for headline variants, reuse `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` per analysis provider.
- **Job config:** `platforms` and `outputTypes` already validated in `POST /api/projects/[id]/job`; worker only reads them. UI already shows "Thumbnails (coming soon)" and "Posters (coming soon)" — can remove "(coming soon)" once stages are wired.

---

## Suggested order of implementation

1. **Types (1)** — So the rest of the code is type-safe and payload shape is clear.
2. **Frame extraction (2)** — FFmpeg helper; no image lib yet, just need a frame file for testing.
3. **Image lib and render (3)** — Add Sharp (or chosen lib), implement render helpers with optional text overlay.
4. **Headlines (4)** — Decide copy vs LLM; implement or document; use in stages.
5. **Stages (5, 6)** — Thumbnails stage then posters stage; both use frame + copy + render.
6. **Pipeline and API (7, 8, 9)** — Wire worker; document S3 keys; add outputs API with signed URLs.

---

## Optional / later (out of scope for Day 8)

- **Brand kit:** MVP scope mentions "primary color, logo URL, font preference" for thumbnails/posters; can add in a follow-up (template reads optional brand color/font).
- **Multiple thumbnail sizes:** MVP says "YouTube (1280×720), and any other platform user selected"; start with one size (1280×720), add platform-specific sizes later if needed.
- **Animated posters:** MVP says "Optional: simple animated version" for stories; not in Day 8 scope.

---

*References: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md), [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [BUILD_SPEC.md](./BUILD_SPEC.md), [day7_tasks.md](./day7_tasks.md).*
