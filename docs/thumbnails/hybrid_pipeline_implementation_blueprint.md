# Hybrid thumbnail pipeline — implementation blueprint

**Status:** Engineering blueprint (internal)  
**Audience:** Engineers implementing the full hybrid pipeline end-to-end  
**Source spec:** External doc *Repurpo — AI Thumbnail Generation: Complete Architecture* (hybrid: segmentation → bg gen → deterministic composite → coherence on background only → code text → four variants).  
**Repo context:** Extends the existing three-track system documented in `build_plan_full.md` and mapped in `ARCHITECTURE_ALIGNMENT.md`.

This document is the **single ingestible build plan** for the hybrid architecture: it pins **modules, data, APIs, job topology, fallbacks, and acceptance tests**. Any intentional deviation from it must be recorded in `implementation_gap_notes.md` with rationale.

---

## Table of contents

1. [How to use this document](#1-how-to-use-this-document)
2. [Relationship to existing docs and code](#2-relationship-to-existing-docs-and-code)
3. [Non-negotiable invariants](#3-non-negotiable-invariants)
4. [Current baseline vs target state](#4-current-baseline-vs-target-state)
5. [Phase 0 — Decisions before coding](#5-phase-0--decisions-before-coding)
6. [Shared contract — ThumbnailBrief and versioning](#6-shared-contract--thumbnailbrief-and-versioning)
7. [Database — migrations and field-level plan](#7-database--migrations-and-field-level-plan)
8. [Storage and CDN key conventions](#8-storage-and-cdn-key-conventions)
9. [Environment variables](#9-environment-variables)
10. [Stage 1 — Asset selection UI and frame pipeline](#10-stage-1--asset-selection-ui-and-frame-pipeline)
11. [Stage 2 — Segmentation and subject enhancement](#11-stage-2--segmentation-and-subject-enhancement)
12. [Stage 3a — Background generation](#12-stage-3a--background-generation)
13. [Stage 3b — Placement map](#13-stage-3b--placement-map)
14. [Stage 4 — Deterministic composite](#14-stage-4--deterministic-composite)
15. [Stage 5 — AI coherence pass (background only)](#15-stage-5--ai-coherence-pass-background-only)
16. [Stage 6 — Text system (code-rendered)](#16-stage-6--text-system-code-rendered)
17. [Stage 7 — Four variants and export formats](#17-stage-7--four-variants-and-export-formats)
18. [Creator taste model — extensions and learning](#18-creator-taste-model--extensions-and-learning)
19. [Job queue — BullMQ topology and orchestration](#19-job-queue--bullmq-topology-and-orchestration)
20. [API surface — full contract](#20-api-surface--full-contract)
21. [Error handling and fallback matrix](#21-error-handling-and-fallback-matrix)
22. [Frontend surfaces](#22-frontend-surfaces)
23. [Observability and operations](#23-observability-and-operations)
24. [Testing strategy](#24-testing-strategy)
25. [Sprint execution plan (granular)](#25-sprint-execution-plan-granular)
26. [Appendix A — Canonical TypeScript types](#appendix-a--canonical-typescript-types)
27. [Appendix B — Background prompt template keys](#appendix-b--background-prompt-template-keys)
28. [Appendix C — Enhancement and text template inventories](#appendix-c--enhancement-and-text-template-inventories)
29. [Appendix D — Module manifests (files and exported functions)](#appendix-d--module-manifests-files-and-exported-functions)
30. [Appendix E — UI frame classifier (numeric specification)](#appendix-e--ui-frame-classifier-numeric-specification)
31. [Appendix F — Coherence blend (Sharp step-by-step)](#appendix-f--coherence-blend-sharp-step-by-step)
32. [Appendix G — Content kit and transcript wiring](#appendix-g--content-kit-and-transcript-wiring)
33. [Appendix H — Prisma migration runbook](#appendix-h--prisma-migration-runbook)
34. [Appendix I — Security and authorization](#appendix-i--security-and-authorization)
35. [Appendix J — Spec cross-check resolution index](#appendix-j--spec-cross-check-resolution-index)

---

## 1. How to use this document

- **Implementation order:** Follow [§25 Sprint execution plan](#25-sprint-execution-plan-granular). Earlier sprints unblock later ones.
- **Breaking changes:** The `ThumbnailBrief` contract ([§6](#6-shared-contract--thumbnailbrief-and-versioning)) is a **versioned boundary**. Any field add/remove/rename requires a **schema version bump** and a migration path for in-flight jobs.
- **Traceability:** Each stage section lists **inputs, outputs, proposed file paths, and acceptance criteria**. Treat unchecked acceptance criteria as **not done**.
- **Deviations:** Record in `implementation_gap_notes.md`; link the section number here.
- **Spec parity:** [Appendix J](#appendix-j--spec-cross-check-resolution-index) maps every former “gap” to the section where it is specified.

---

## 2. Relationship to existing docs and code

| Concern | Existing doc / code | This blueprint |
|--------|---------------------|----------------|
| Product overview | `thumbnail_system_overview.md` | Does not replace; adds engineering detail |
| Original phased plan | `build_plan_full.md` | Supersedes **rendering/sub-pipeline detail** where hybrid doc differs; Track A/B/C still valid for org |
| Spec ↔ code audit | `ARCHITECTURE_ALIGNMENT.md` | Update after each major milestone |
| Monolithic worker today | `worker/stages/thumbnail-generation-job.ts` | **Replace or fork** into queue stages (see [§19](#19-job-queue--bullmq-topology-and-orchestration)) |
| Contracts | `lib/thumbnail/contracts/ThumbnailBrief.ts`, `CreatorTasteModel.ts` | Extend + version (see [§6](#6-shared-contract--thumbnailbrief-and-versioning), [§7](#7-database--migrations-and-field-level-plan)) |
| Frame scoring | `lib/thumbnail/trackb/frame-scoring.ts` | Extend with UI-frame disqualification + expression weighting ([§10](#10-stage-1--asset-selection-ui-and-frame-pipeline)) |
| Strategy / headline | `lib/thumbnail/trackb/strategy-generator.ts` | Must emit **real headline** from content kit top title ([§10](#10-stage-1--asset-selection-ui-and-frame-pipeline)) |
| Composer | `lib/thumbnail/render/trackc-composer.ts`, `render-variant.ts` | Grow into **hybrid compositor** + text layer pipeline ([§14](#14-stage-4--deterministic-composite)–[§16](#16-stage-6--text-system-code-rendered)) |
| Background AI | `lib/thumbnail/background/background-extension.ts` (stub) | Replace with **Flux background gen** + coherence pass per spec ([§12](#12-stage-3a--background-generation), [§15](#15-stage-5--ai-coherence-pass-background-only)) |
| Learning | `lib/thumbnail/learning/applySelectionToTasteModel.ts`, `oscillation.ts` | Extend with **template affinities** + spec EMA rules ([§18](#18-creator-taste-model--extensions-and-learning)) |
| APIs | `app/api/v1/thumbnails/**` | Add/extend per [§20](#20-api-surface--full-contract) |

---

## 3. Non-negotiable invariants

1. **Faces are never altered by generative models.** Segmentation precedes background generation; coherence runs only on imagery where subject regions are masked out; final blend restores **original subject pixels** (or segmented cutout pixels), not model output.
2. **Text is always rendered in code** (Node `canvas` and/or Sharp pipelines), never as diffusion pixels.
3. **ThumbnailBrief (versioned) is the cross-stage contract.** Producers validate before write; consumers validate after read.
4. **Every external call has a documented fallback** ([§21](#21-error-handling-and-fallback-matrix)).
5. **Four variants per brief** with **distinct** `VariantSpec` (not the same composition with-only-blur deltas).

---

## 4. Current baseline vs target state

### 4.1 What exists today (summary)

- **Prisma:** `CreatorTasteModel`, `ThumbnailBrief`, `ThumbnailVariant`, `ThumbnailVariantRender`, `ThumbnailGenerationJob`, `VideoFrame`, `VideoPhoto`, selection/abandonment events. Job status enum: `queued | extracting_frames | scoring | generating_brief | composing | complete | failed`.
- **Worker:** Single stage file drives extract → score → brief → compose for four variants.
- **APIs:** `generate`, `job/[job_id]`, `video/[video_id]`, variant `select`, `text`, `preview`, `download`, photo upload URLs, selection abandon.
- **Gaps vs hybrid spec:** No persisted `segmentation_results`; no SAM2/rembg pipeline; no Flux background-from-brief; no masked coherence pass; no `placement_map` JSON; brief does not carry `foreground_assets[]` / `background_source` as first-class arrays; `VideoFrame` lacks `isUiFrame`, `disqualified`, `faceCount`, `expression`, `lightingScore`; taste model lacks `template_affinity` / `text_template_affinity` columns (may live in `parameters` Json until migrated).

### 4.2 Target state (summary)

- **User-driven asset selection** (foreground + background roles) before heavy AI.
- **Pipeline stages:** segment → (parallel where safe) background gen + placement map → composite → coherence → text render → multi-format export.
- **BullMQ** (or equivalent) with **named jobs** and explicit dependencies; Redis already assumed available for workers.
- **New/extended persistence** for masks, intermediate composites, per-variant seeds, and regeneration counts.

---

## 5. Phase 0 — Decisions before coding

Resolve and document (ADR or `implementation_gap_notes.md`):

| ID | Topic | Options | Impacts |
|----|--------|---------|---------|
| D1 | SAM2 + Flux provider | fal.ai vs Replicate (latency vs $) | Client SDK, error shapes, timeouts |
| D2 | Vision QA for “no person in bg” | Anthropic vision vs open-source detector | Cost, latency, false positives |
| D3 | UI frame detection runtime | Python (OpenCV) sidecar vs Sharp/Canvas heuristics in Node | Deploy complexity vs parity with spec |
| D4 | Coherence batching | Same queue worker chain vs batched fal calls | Cold start, cost |
| D5 | Regenerate limit semantics | 3 per brief, reset when? | DB counter + API |
| D6 | Text template UX timing | Post-generation re-render only (spec recommendation) vs pre-bake | API design |
| D7 | EMA alpha | Spec `0.25` vs existing code `0.3` | **Pick one** and update all learning paths |

**Exit criterion:** Decision log committed; env templates updated ([§9](#9-environment-variables)).

---

## 6. Shared contract — ThumbnailBrief and versioning

### 6.1 Versioning strategy

- Keep `ThumbnailBrief.schemaVersion` in DB (already present).
- Introduce **`hybrid-v1`** (name TBD) when adding: `foreground_assets`, `background_source_id`, `placement_map`, `variant_specs`, `enhancement_templates` on brief, `dominant_palette` snapshot on brief for job immutability.
- Runtime: **Zod** (or existing validator pattern) in `lib/thumbnail/contracts/` — one `parseThumbnailBriefV1` / `parseHybridBrief` per version.

### 6.2 Field mapping spec → Prisma

The external spec’s flat `ThumbnailBrief` may not fit one SQL row without JSON columns. **Recommended:**

- **Scalar columns** for query/index needs: `headlineText`, `subText`, `emotionTarget`, `archetype`, `faceProminence`, `textSizeRatio`, `colourTemperature`, `contrastLevel`, `fontFamily`, `fontWeight`, `topicTags`, **`dominantPaletteSnapshot`** (String[] or duplicate Json for immutability).
- **Json columns** (add to `ThumbnailBrief` or related table):
  - `foregroundAssets` — `ForegroundAsset[]`
  - `placementMap` — `PlacementMap | null` after stage 3b
  - `variantSpecs` — `VariantSpec[]` (four entries)
  - `enhancementTemplatesDefault` — ordered list for brief-level defaults
  - **`contentContextSnapshot`** — optional provenance blob (see [Appendix G](#appendix-g--content-kit-and-transcript-wiring))
- **Per-variant** fields remain on `ThumbnailVariant` but must align with `VariantSpec`: `textTemplateId`, `backgroundTemplateKey`, `fluxSeed`, `segmentationAssetIds`, paths to intermediate artifacts.

### 6.3 Immutability rules

- Once a job passes **segmentation complete**, **foreground asset IDs** must not change without a new `brief_id` / new job.
- **Taste model** on the server at job start should be **snapshotted into the brief** (or job payload) so regeneration reproduces unless user requests refresh.

### 6.4 Contract validation (closes spec §4 gaps)

| Rule | Implementation |
|------|----------------|
| **Headline length** | Max **7 words** after tokenization (split on whitespace). Validator: `z.string().refine(w => w.split(/\s+/).filter(Boolean).length <= 7)`. On overflow: truncate with ellipsis `…` or take first 7 words — **product choice**; document in UI. |
| **Font family** | Allow-list only: `Inter`, `Bebas Neue`, `Montserrat`, `Oswald` (match spec). Reject unknown fonts at parse time; fallback `Montserrat`. |
| **Font weights** | Bundle TTF/OTF per family for weights **400, 700, 900** where templates use `bold` / `900`; register in `fonts.ts` so `font_weight` on brief maps to canvas `font` string. |
| **Per-variant seeds** | `ThumbnailVariant.fluxSeed` (Int, required for hybrid) seeds **Flux txt2img**, **Flux img2img coherence**, and **deterministic RNG** (speed lines / particles). Generate with `crypto.randomInt` on variant row create; store for reproducibility. |
| **Dominant palette snapshot** | At brief creation, copy `CreatorTasteModel.dominantPalette` → `ThumbnailBrief` field `dominantPaletteSnapshot` (new column or Json) so background gen does not read live taste mid-job. |
| **Breaking-change policy** | Any change to fields above → bump `schemaVersion` and extend Zod with a new parser version. |

---

## 7. Database — migrations and field-level plan

### 7.1 Extend `VideoFrame`

Add columns (names camelCase in Prisma):

| Column | Type | Purpose |
|--------|------|---------|
| `faceDetected` | Boolean | From scorer |
| `faceCount` | Int | Optional |
| `expressionQuality` | Float? | Weighted expression score |
| `isUiFrame` | Boolean | UI/screencast disqualification |
| `disqualified` | Boolean | Exclude from auto-pick (user may still override if product allows) |
| `disqualifyReason` | String? | e.g. `ui_frame` |
| `lightingScore` | Float? | Spec scorer component |
| `compositeScore` | Float? | Final ordering score for API |
| `scenicScore` | Float? | Optional; see [§10.9](#109-suggested-foreground--background-ids) |

**`VideoFrame.source` (extractor):** Use a closed set aligned with spec §14: `scene_change` \| `audio_peak` \| `extract_candidate` \| (existing repo values). Document in Prisma comment; validate on write.

**Indexes:** `[briefId, compositeScore]`, `[userId, projectId]` if frames become project-scoped without brief — align with current `briefId` usage.

### 7.2 Extend `VideoPhoto`

Already has `faceDetected`, `score`, `qualityWarning`. Add `projectId` or ensure linkage to **video/project** for `GET assets` (today `briefId` optional).

### 7.3 New model: `ThumbnailSegmentationResult` (or name aligned with Prisma style)

| Field | Type |
|-------|------|
| `id` | cuid |
| `briefId` | FK → ThumbnailBrief |
| `assetId` | String (frame or photo id) |
| `assetType` | enum: frame \| photo |
| `maskedPngStorageKey` | String |
| `maskStorageKey` | String |
| `faceBoundingBoxes` | Json (Rect[]) |
| `subjectBbox` | Json (Rect) |
| `provider` | String (sam2 \| rembg \| none) |
| `createdAt` | DateTime |

### 7.4 Extend `ThumbnailVariant`

| Field | Type | Purpose |
|-------|------|--------|
| `backgroundStorageKey` | String? | Generated bg |
| `compositePreCoherenceKey` | String? | After stage 4 |
| `compositePostCoherenceKey` | String? | After stage 5 |
| `textLayerStorageKey` | String? | Debug/preview |
| `backgroundTemplateKey` | String? | Maps to BACKGROUND_PROMPT_TEMPLATES |
| `fluxSeed` | Int? | Reproducibility |
| `regenerationCount` | Int @default(0) | Enforce max 3 per variant or per brief (product rule) |
| `regeneratedFromId` | String? | FK → `ThumbnailVariant.id` (nullable); lineage when user regenerates from a variant |

Keep `ThumbnailVariantRender` for youtube / instagram / linkedin outputs.

### 7.5 Job model evolution

Either:

- **Option A:** Extend `ThumbnailJobStatus` with hybrid stages: `asset_selection | segmenting | generating_background | compositing | coherence_pass | rendering_text | complete | failed`, **or**
- **Option B:** Keep coarse statuses for API compatibility and store **fine-grained** `currentStage` string + progress on `ThumbnailGenerationJob` (add columns `currentStage`, `fallbackUsed`).

**Recommendation:** Option B for fewer enum migrations — add `currentStage: String?`, `fallbackUsed: String?`, `hybridPipelineVersion: String?`, **`partialArtifactKeys` Json?** (safe partial outputs after timeout — [§21.1](#211-stage-timeout-and-partial-results-spec-17)).

### 7.6 Taste model evolution

Add columns on `CreatorTasteModel`:

| Column | Type |
|--------|------|
| `templateAffinity` | Json (Record template → number) |
| `textTemplateAffinity` | Json (Record template id → number) |
| `pinnedDimensions` | String[] |
| `selectionCount` | Int |
| `oscillationGuard` | Boolean @default(false) |

Alternatively store in `parameters` Json until stable — **migrate to columns** once shape stabilizes (better query/debug).

**`source` union (spec §13):** Persist `channel_scrape` \| `user_selection` \| `explicit_pref` \| **`onboarding`**. Prisma: `String` with app-level enum validation.

### 7.7 Single job record (vs spec `thumbnail_jobs` table)

The external spec names a separate `thumbnail_jobs` table. **Do not** duplicate: extend **`ThumbnailGenerationJob`** with `currentStage`, `fallbackUsed`, `hybridPipelineVersion`, `partialArtifactKeys` (Json, optional). All status for API comes from this row + related `ThumbnailBrief`.

---

## 8. Storage and CDN key conventions

Align with `lib/storage.ts` (S3 keys). Proposed prefix pattern:

```
thumbnails/{briefId}/{variantType}/
  background.jpg
  composite_pre_coherence.jpg
  composite_post_coherence.jpg
  text_layer.png
  youtube.jpg | instagram.jpg | linkedin.jpg   (or via ThumbnailVariantRender only)

thumbnails/{briefId}/segmentation/{assetId}/
  subject_masked.png
  subject_mask.png
  subject_enhanced.png   (optional intermediate)

thumbnails/temp/{jobId}/
  masked_for_coherence.jpg   (TTL cleanup)
```

**Rules:**

- All worker writes go through existing upload helpers.
- Temp objects: lifecycle rule or cron deletion after 24–48h.

---

## 9. Environment variables

| Variable | Purpose |
|----------|---------|
| `FAL_KEY` or provider equivalent | SAM2, Flux txt2img, Flux img2img |
| `THUMBNAIL_HYBRID_ENABLED` | Feature flag rollout |
| `THUMBNAIL_COHERENCE_STRENGTH` | Default 0.25, override for experiments |
| `THUMBNAIL_BG_STEPS` | Flux steps (spec 28) |
| `THUMBNAIL_VISION_QA_ENABLED` | Toggle person-in-bg check |
| `ANTHROPIC_API_KEY` | If using Claude for QA |
| `THUMBNAIL_REGEN_LIMIT` | Default 3 |
| `REDIS_URL` | BullMQ |
| `VISION_QA_MODEL` | e.g. `claude-sonnet-4-20250514` — background person check ([§12.8](#128-pinned-model-ids-and-flux-slugs)) |
| `FAL_FLUX_TXT2IMG_MODEL` | Default `fal-ai/flux/dev` |
| `FAL_FLUX_IMG2IMG_MODEL` | Default `fal-ai/flux/dev/image-to-image` |
| `FAL_SAM2_MODEL` | Default `fal-ai/sam2` — verify slug against current fal catalog |
| `THUMBNAIL_JOB_STAGE_TIMEOUT_MS` | Default `90000` — pairs with [§21](#21-error-handling-and-fallback-matrix) partial result policy |

---

## 10. Stage 1 — Asset selection UI and frame pipeline

### 10.1 Purpose

Eliminate wrong auto-selected frames. Creator assigns **subject** and **background** roles; multiple subjects allowed for `split_panel`.

### 10.2 Frame pre-filter (UI / screencast)

**Spec algorithm:** edge density in top strip, full-frame edge density, horizontal line density → score > threshold ⇒ UI frame.

**Implementation tasks:**

1. Add module `lib/thumbnail/trackb/ui-frame-classifier.ts` (Node) **or** `services/frame-classifier/` Python invoked from worker — **decide in D3**.
2. On each extracted candidate frame (buffer or path), compute metrics; set `VideoFrame.isUiFrame`, `disqualified`, `disqualifyReason`.
3. Unit tests: fixture images (browser chrome, talking head, IDE screenshot).

### 10.3 Display scoring

Implement `scoreFrameForDisplay` per spec: sharpness (Laplacian variance), face presence, lighting histogram — combine into `compositeScore`. Store components on `VideoFrame` for debugging.

### 10.4 Expression quality (Track B extension)

Extend `lib/thumbnail/trackb/frame-scoring.ts`:

- If face detected, add signal for **sharp eyes / mouth contrast** (heuristic) or optional MediaPipe — gated by flag.
- Weight in total score so “open expression” ranks above neutral blur.

### 10.5 Strategy generator — real headline

In `lib/thumbnail/trackb/strategy-generator.ts` (and any Gemini/LLM prompts):

- **Must** set `headlineText` from **top content-kit title** when available (Project job outputs / copy generation).
- Remove any placeholder strings (`Test-v1.08` class).
- Enforce max length (~7 words) with truncation + ellipsis rules (product copy).

**Acceptance:**

- [ ] New integration test: mock content kit with known title → brief contains that title.
- [ ] UI frames never receive highest `suggested_*` unless no alternatives exist (product choice: document if user can pick disqualified).

### 10.6 API: `GET /api/v1/thumbnails/assets/:video_id`

**Note:** Repo uses `project` as video source; map `video_id` to `projectId` if API keeps `video_id` name for compatibility.

**Response (JSON):**

```typescript
interface AssetSelectionResponse {
  video_id: string
  frames: FrameCandidate[]
  uploaded_photos: PhotoAsset[]
  suggested_foreground_id: string | null
  suggested_background_id: string | null
}

interface FrameCandidate {
  frame_id: string
  timestamp_ms: number
  preview_url: string   // presigned or CDN URL, width 640
  score: number
  face_detected: boolean
  disqualified: boolean
  disqualify_reason?: string
}
```

**Implementation:** New route file `app/api/v1/thumbnails/assets/[video_id]/route.ts` (or under `project` id). Use Sharp to generate 640w preview if not stored.

### 10.7 API: `POST /api/v1/thumbnails/generate` (body extension)

Extend existing `app/api/v1/thumbnails/generate/route.ts` body:

```json
{
  "video_id": "...",
  "foreground_assets": [
    { "asset_id": "...", "asset_type": "frame", "role": "primary_subject" }
  ],
  "background_source_id": "..."
}
```

**Server actions:**

1. Validate asset IDs belong to user + project.
2. Create `ThumbnailBrief` row with hybrid fields + snapshot taste params.
3. Enqueue **hybrid job** (BullMQ) with `briefId`.
4. Return `{ "job_id": "...", "estimated_seconds": N }`.

**Acceptance:**

- [ ] Invalid cross-user assets → 403.
- [ ] Missing foreground → 400.

### 10.8 `PhotoAsset` type (spec §5)

Define explicitly alongside `FrameCandidate`:

```typescript
interface PhotoAsset {
  photo_id: string
  preview_url: string
  storage_path: string   // S3 key for full-res
  score: number
  face_detected: boolean
  quality_warning?: string
}
```

Use in Zod + OpenAPI for `GET assets` and client types.

### 10.9 Suggested foreground / background IDs

| Field | Rule |
|-------|------|
| `suggested_foreground_id` | Highest **`compositeScore`** among frames with `disqualified === false`. If none, **null** (user must pick from list including disqualified if product allows). |
| `suggested_background_id` | Among non-disqualified frames **excluding** the suggested foreground id: pick **second-highest** `compositeScore`. **Scenic tie-break (optional):** if `scenicScore` is computed, prefer higher `scenicScore` when scores within ε (e.g. 0.05). **Scenic heuristic v1:** `scenicScore = normalize(sharpness) * (1 - min(uiScore, 1)) * aspectRatioPenalty` where `aspectRatioPenalty` penalizes extreme portrait crops for “wide” bg feel — tune in QA. |

### 10.10 UI classifier — `colour_std` term (spec §5)

The spec computes `colour_std` in `is_ui_frame` but does not add it to the combined score. **Resolution:** add optional fifth term with small weight so UI-like colour variance contributes:

`uiScore = top*0.35 + full*0.30 + hLine*0.30 + normalize(colour_std)*0.05` (tunable).

Alternatively omit `colour_std` entirely and document “dropped as redundant with edge metrics.” Pick one in `implementation_gap_notes.md` after A/B on fixtures.

### 10.11 Archetype — `split_panel` asset validation

On `POST /thumbnails/generate`, if `ThumbnailBrief.archetype === 'split_panel'`:

- Require **`foreground_assets.length >= 2`** with roles `primary_subject` + `secondary_subject` (or two primaries per product rules).
- Return **400** with code `split_panel_requires_two_subjects` if violated.

---

## 11. Stage 2 — Segmentation and subject enhancement

### 11.1 Purpose

Produce **transparent PNG** cutouts + binary masks + face boxes for placement and coherence masking.

### 11.2 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/segmentation/sam2-client.ts` | fal.ai SAM2 subscribe wrapper |
| `lib/thumbnail/hybrid/segmentation/segment-asset.ts` | Orchestrate: URL → API → store → DB row |
| `lib/thumbnail/hybrid/segmentation/rembg-fallback.ts` | Local or serverless rembg |
| `lib/thumbnail/hybrid/segmentation/face-boxes.ts` | Run face detection on masked PNG (Sharp/canvas or lightweight model) |
| `lib/thumbnail/hybrid/segmentation/subject-enhance.ts` | Port PIL logic to Sharp pipeline (brightness, contrast, sharpness, warmth on RGB only, preserve alpha) |

### 11.3 SAM2 invocation

- Input: **public URL** of source image (presigned GET). Ensure TTL covers job duration.
- **Pinned fal request body (spec §6):** `multimask_output: false`, `output_format: 'png'`, `image_url: <url>`.
- Output: segmented image URL + mask URL — **normalize in a single adapter** `normalizeSam2Response(raw: unknown): { maskedImageUrl: string; maskUrl: string; boundingBox: Rect }` (field names differ by provider version).
- Store assets under [§8](#8-storage-and-cdn-key-conventions) (`thumbnails/{briefId}/segmentation/{assetId}/…`). Spec’s `thumbnails/${assetId}/` only is **deprecated** here: brief-scoped paths avoid collisions and ease GC.

### 11.4 Quality checks and retries

1. If mask area < 10% of image or mask has large holes (morphology heuristic), **retry** with point prompt at **face centroid** (if face box exists).
2. If retry fails → **rembg**.
3. If rembg fails → `provider: none`, use full frame; downstream compositor uses **overlay-only** templates.

**Persist** `provider` on `ThumbnailSegmentationResult`.

### 11.5 Acceptance

- [ ] At least one integration test with mocked fal response writes DB + storage keys.
- [ ] Fallback chain covered in unit tests.

---

## 12. Stage 3a — Background generation

### 12.1 Purpose

Generate **1280×720** background **with no people**. Prompt is built from **taste snapshot + archetype + emotion + topic_tags + subject placement hint**.

### 12.2 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/background/prompt-templates.ts` | `BACKGROUND_PROMPT_TEMPLATES` map ([Appendix B](#appendix-b--background-prompt-template-keys)) |
| `lib/thumbnail/hybrid/background/build-background-prompt.ts` | `buildBackgroundPrompt(config)` + `BACKGROUND_NEGATIVE_PROMPT` |
| `lib/thumbnail/hybrid/background/generate-background.ts` | Flux txt2img call, seed, store CDN |
| `lib/thumbnail/hybrid/background/qa-no-person.ts` | Vision YES/NO; retry with stronger negative |

### 12.3 Template key selection

Map `(archetype, emotion_target, variant_type)` → `templateKey`. Document matrix in code (single source table). Four variants **must** use **different** template keys or different seeds + template params so outputs diverge.

### 12.4 Reconcile spec typo

Spec references `brief.creator_taste_model.dominant_palette` — implementation passes **`dominantPaletteSnapshot`** from the brief row ([§6.4](#64-contract-validation-closes-spec-4-gaps)).

### 12.5 `topic_tags` in the dynamic prompt (spec §7 bug)

`BackgroundPromptConfig` includes `topic_tags` but the reference `buildBackgroundPrompt` never appends them. **Always append** when non-empty:

`parts.push(\`themes and topics: ${topic_tags.slice(0, 8).join(', ')}\`)`  

(cap length to control token size).

### 12.6 Cost / call budget (reconciles spec §19 ambiguity)

| Call type | Count per video (baseline) | Notes |
|-----------|----------------------------|--------|
| SAM2 | × *N* foreground assets | Typically 1–2 |
| Flux txt2img | **4** | One background per variant |
| Vision QA | ≤ 4 × (1 + retries) | Gate with `THUMBNAIL_VISION_QA_ENABLED` |
| Flux img2img coherence | **4** | One per variant post-composite |
| **Total Flux** | **8** | Not 16 unless you add extra candidate generations |

Track spend in observability; alert when over budget.

### 12.7 Pinned Flux txt2img defaults (spec §7)

| Parameter | Value |
|-----------|--------|
| Model slug | `FAL_FLUX_TXT2IMG_MODEL` (default `fal-ai/flux/dev`) |
| `image_size` | `{ width: 1280, height: 720 }` |
| `num_inference_steps` | `THUMBNAIL_BG_STEPS` (28) |
| `guidance_scale` | 7.5 |
| `num_images` | 1 |

Seed from `ThumbnailVariant.fluxSeed`.

### 12.8 Pinned model IDs and Flux slugs

| Use | Default |
|-----|---------|
| Person-in-bg QA | `VISION_QA_MODEL` — **binary YES/NO** prompt per spec §7; implement `parseYesNo(content: string): boolean` defensively |
| Coherence img2img | [§15.3](#153-pinned-coherence-api-parameters) |

### 12.9 Acceptance

- [ ] Prompt builder unit tests: each archetype emits exclusions `no people, no text`; **topic_tags** appear when provided.
- [ ] QA retry path tested with mock.

---

## 13. Stage 3b — Placement map

### 13.1 Purpose

Deterministic **subject zones**, **text zone**, **face exclusion rects**, **quiet zones** (initially layout-derived; optionally refined from bg edge map in v2).

### 13.2 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/placement/archetype-layouts.ts` | `ARCHETYPE_LAYOUTS` constant |
| `lib/thumbnail/hybrid/placement/build-placement-map.ts` | `buildPlacementMap(input)` |
| `lib/thumbnail/hybrid/placement/build-text-zone.ts` | `buildTextZone` |

### 13.3 Dependency ordering

**Requires** `segmentation_results` for **aspect ratio** and face boxes. Therefore:

- Run **after** segmentation completes for all foreground assets.
- **Background generation** can start **in parallel** once **subject_placement_for_bg** is known from archetype alone (does not need segmentation aspect ratio for first pass) **or** serialize bg after placement for tighter quiet-zone prompts — **product choice**:
  - **v1:** Parallel: bg uses archetype-only placement hint; placement map refines subject scaling only.
  - **v2:** Bg waits for `subject_bbox` aspect ratio to adjust prompt “negative space” side.

Document chosen behavior in `implementation_gap_notes.md`.

### 13.4 Vertical alignment completeness

Spec snippet centers `y` for all cases — implement explicit **`v_align`** handling (`top`, `bottom`, `centre`) per archetype in `buildPlacementMap`.

### 13.5 `buildTextZone` — `bottom_bar` (spec §8 bug)

`split_panel` uses `text_zone.position: 'bottom_bar'` with `height_ratio: 0.18`. Add an explicit branch:

```typescript
case 'bottom_bar': {
  const h = Math.round(canvas.height * (layout.text_zone.height_ratio ?? 0.18))
  zone = { x: 0, y: canvas.height - h, width: canvas.width, height: h }
  break
}
```

### 13.6 Face exclusion rects — coordinate translation (spec §8 bug)

Never use `find()?.x + bbox.x` unparenthesized. Use:

```typescript
const zone = subject_zones.find(z => z.asset_id === seg.asset_id)
const zx = zone?.x ?? 0
const zy = zone?.y ?? 0
// face boxes are in subject-local coords relative to segmented image:
x: zx + fb.x, y: zy + fb.y
```

Validate `zone` exists when face boxes non-empty; log if missing.

### 13.7 Acceptance

- [ ] Golden tests: for each `ThumbnailArchetype`, placement JSON matches fixture (subject not overlapping text zone invariants).
- [ ] `split_panel` includes **bottom_bar** text zone height.

---

## 14. Stage 4 — Deterministic composite

### 14.1 Purpose

Stack layers: background → pre-subject templates → resized subjects → post-subject templates → LUT grade → vignette. **No text.**

### 14.2 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/composite/composite-pre-coherence.ts` | Sharp pipeline main |
| `lib/thumbnail/hybrid/composite/enhancement-templates.ts` | Pure functions: outline, glow, speed lines, particles, drop shadow, rim light, halftone, neon |
| `lib/thumbnail/hybrid/composite/lut-and-vignette.ts` | LUT overlay + vignette by contrast |

### 14.3 Template ordering

Brief carries `enhancement_templates: EnhancementTemplate[]` ordered **bottom → top**. Compositor splits into **pre-subject** vs **post-subject** sets (see spec). Document split table in code.

**Canonical `TEMPLATE_SPLIT` (minimum):**

| Template | Layer |
|----------|--------|
| `colour_glow`, `speed_lines`, `particle_burst`, `halftone_bg` | Pre-subject (behind subject) |
| `hard_white_outline`, `drop_shadow`, `rim_light`, `neon_outline` | Post-subject |
| `vignette_clean`, `cinematic_grade` | Post-subject or global (after subject); vignette last before coherence |

### 14.4 Enhancement alias map (spec §9 vs §4 enum drift)

The Python `TEMPLATE_ARCHETYPE_AFFINITY` snippet uses names like `colour_grade_cinematic`, `god_ray`, `selective_blur` that are **not** in §4 `EnhancementTemplate`. **Resolve** via a static map in `enhancement-templates.ts`:

| Alias (doc / legacy) | Canonical enum |
|----------------------|----------------|
| `colour_grade_cinematic`, `colour_grade_clean`, `colour_grade_split`, `colour_grade_neon` | `cinematic_grade` (parameterize LUT id) |
| `god_ray` | `cinematic_grade` + optional extra ray overlay (v2) or skip |
| `selective_blur` | `vignette_clean` + blur pass (v2) or `drop_shadow` fallback |
| `gaming_hype` archetype row | Use `speed_lines` + `neon_outline` |

### 14.5 Determinism

Speed lines / particles use **RNG seeded** from `variant.fluxSeed` via a small PRNG (`seedrandom` or `mulberry32(fluxSeed)`) — **never** `Math.random` in production render path.

### 14.6 `draw_star` (spec §9)

Implement `drawStar(ctx, center, radius, fillRgba)` in shared utils (used by `particle_burst`). Five-point star path or simplified diamond if needed for MVP.

### 14.7 Intermediate file format

Spec uses `composite_pre_coherence.jpg`. **Prefer `composite_pre_coherence.png`** for lossless multi-layer flatten debugging; if storage cost matters, JPEG quality ≥ 95 after flatten. Coherence input must match dimensions 1280×720.

### 14.8 Runtime choice

**Node Sharp only** for compositor + enhancement in v1 (aligns with worker). If Pillow ports are used, isolate in a sidecar; default path is single runtime.

### 14.9 Acceptance

- [ ] Snapshot test per template type on fixed fixtures.
- [ ] Output dimensions exactly 1280×720.

---

## 15. Stage 5 — AI coherence pass (background only)

### 15.1 Purpose

Harmonize lighting/color between background and pasted subject **without** touching subject pixels.

### 15.2 Steps

1. Load `composite_pre_coherence`.
2. **Mask subjects:** For each `subject_zone`, composite **black** rectangle (spec) **or** prefer compositing using **high-res alpha mask** warped to zone for smoother coherence — if deviating, document.
3. Upload masked image; call **Flux img2img** with **low strength** (~0.25), short prompt from `buildCoherencePrompt(brief)`.
4. **Blend:** Base = coherence output; overlay **subject-only** from original composite using binary/soft mask.
5. Store `composite_post_coherence`.

### 15.3 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/coherence/mask-subjects.ts` | Sharp |
| `lib/thumbnail/hybrid/coherence/run-coherence.ts` | fal img2img |
| `lib/thumbnail/hybrid/coherence/blend-subject-back.ts` | Sharp mask compositing |

### 15.4 Pinned coherence API parameters (spec §10)

| Parameter | Value |
|-----------|--------|
| Model | `FAL_FLUX_IMG2IMG_MODEL` (default `fal-ai/flux/dev/image-to-image`) |
| `strength` | `THUMBNAIL_COHERENCE_STRENGTH` (0.25) |
| `num_inference_steps` | 20 |
| `guidance_scale` | 5.0 |
| `negative_prompt` | `text, watermark, logo, people, faces, person` |
| `seed` | `ThumbnailVariant.fluxSeed` (same variant as txt2img for traceability, or derive `fluxSeed + 1000` if provider requires unique seeds — document) |

### 15.5 Fallback

On any failure → skip coherence; **post** path = **pre** path for text stage.

### 15.6 Acceptance

- [ ] Pixel-diff test: subject bounding region **unchanged** vs original subject layer (allow compression tolerance).

---

## 16. Stage 6 — Text system (code-rendered)

### 16.1 Purpose

Render headline (+ optional sub) onto transparent PNG; composite as **top** layer.

### 16.2 Module layout

| Path | Responsibility |
|------|----------------|
| `lib/thumbnail/hybrid/text/fonts.ts` | registerFont paths, bundling via `public/fonts` or package |
| `lib/thumbnail/hybrid/text/canvas-utils.ts` | `wrapText`, `roundRect`, `measureFit`, `drawStar` (if text layer needs decorative stars) |
| `lib/thumbnail/hybrid/text/select-colours.ts` | Zone sampling + WCAG contrast ([§16.6](#166-contrast-selection-spec-11-fix)) |
| `lib/thumbnail/hybrid/text/templates/index.ts` | `TEXT_TEMPLATES` registry ([Appendix C](#appendix-c--enhancement-and-text-template-inventories)) |
| `lib/thumbnail/hybrid/text/render-text-layer.ts` | `renderTextLayer(config)` |

### 16.3 `TextRenderConfig` (complete)

Include: `headline`, `sub_text?`, `text_zone`, `font_family`, **`font_weight`** (`regular` \| `bold` \| `black`), `text_template`, `emotion_target`, `canvas_width`, `canvas_height`, **`dominant_palette`**: `string[]`, **`text_colours`**: `{ primary, secondary, backing }` (output of `selectTextColours`, **not** mixed naming with “palette”).

Templates must use **`font_weight`** from config for the headline unless a template intentionally overrides (document in template).

### 16.4 Template implementation notes

- Precompute `selectTextColours` **once** per render; pass **`text_colours`** into `template.render(ctx, config)`.
- Implement helpers in `canvas-utils.ts`: `wrapText`, `roundRect`, `measureFit`.

### 16.5 Emoji / colour glyph font

Register **Noto Color Emoji** (or `Segoe UI Emoji` on Windows) as fallback for `emoji_accent` template in addition to `serif` size shell — test on Linux CI.

### 16.6 Contrast selection (spec §11 fix)

The reference `getContrastRatio(colour, avgBrightness)` is invalid. **Correct algorithm:**

1. Extract text zone from **post-coherence** composite (same as spec).
2. Compute **average RGB** of zone pixels → `backdropColor` `{ r, g, b }`.
3. For each candidate text colour (hex), convert to sRGB and compute **WCAG 2.1 contrast ratio** vs `backdropColor` (or vs worst-case sample in zone for safety).
4. Pick highest ratio ≥ **4.5**; if none, apply **backing** rect and re-test.

Implement `contrastRatioRgb(hex: string, rgb: {r,g,b}): number` using relative luminance.

### 16.7 Template affinities in product

Use `TextTemplate.archetype_affinity` and `emotion_affinity` to **order** template picker (higher overlap first) and **default** template for new users — not documentation-only.

### 16.8 APIs

- `POST /api/v1/thumbnails/:variant_id/text` — update headline/sub, re-run **text stage only** against stored `composite_post_coherence` key.
- `POST /api/v1/thumbnails/:variant_id/text-template` — swap template id, same.
- Response `updated_preview_url` must match the same origin + path pattern as `GET .../preview` for the variant ([§20](#20-api-surface--full-contract)).

### 16.9 Acceptance

- [ ] Contrast ratio logged to `ThumbnailVariant.imageContrastRatio`; fallback if < 4.5:1 (backing rect / colour flip).
- [ ] Unit test: `selectTextColours` picks readable text on dark and light zone fixtures.

---

## 17. Stage 7 — Four variants and export formats

### 17.1 Variant specs

Each of four DB variants must have distinct:

- `backgroundTemplateKey` (or equivalent)
- `enhancement_templates` ordering/content
- `text_template_id`
- Optional `colour_temperature_override`, `contrast_override`, `archetype_override`

Define default quad in `lib/thumbnail/hybrid/variants/default-variant-specs.ts`. **Distinctness rule:** each variant must differ in at least one of **`backgroundTemplateKey`**, **`enhancement_templates`**, **`text_template_id`** (and typically `fluxSeed`); blur-only deltas are **forbidden**.

### 17.2 Export formats

After final 1280×720 JPEG/PNG:

| Format | Size | Sharp options |
|--------|------|----------------|
| youtube | 1280×720 | fit fill |
| instagram | 1080×1080 | cover centre |
| linkedin | 1200×628 | cover centre |

Write through `ThumbnailVariantRender` rows (existing pattern in `thumbnail-generation-job.ts`).

### 17.3 Acceptance

- [ ] Four variants side-by-side visual review checklist (human gate) in `docs/runbooks/`.

---

## 18. Creator taste model — extensions and learning

### 18.1 New fields

See [§7.6](#76-taste-model-evolution). Implement `pinnedDimensions` read from existing explicit pref system (`lib/thumbnail/taste/explicitDimensions.ts`) — **unify** semantics: pinned ⇒ learning skip.

### 18.2 EMA updates from selection

On `POST .../select`:

1. Load `CreatorTasteModel`.
2. Apply updates per spec: `face_prominence`, `text_size_ratio`, `colour_temperature`, `contrast_level`, archetype confidence rules, `template_affinity`, `text_template_affinity`.
3. **Oscillation guard:** if last 5 selections span ≥3 archetypes → set `oscillationGuard = true` and pause archetype learning until user explicit archetype set (spec).

**Reconcile** with existing `applySelectionToTasteModel.ts` (archetype lock after 3 consecutive same archetype). **Merge rules (precedence):**

| Mechanism | Behavior |
|-----------|----------|
| **Pinned dimensions** | Never update listed fields from learning. |
| **Archetype lock (3 consecutive same)** | Set `archetypeLocked` — stop archetype *drift* from selection; still allow template affinities unless product says otherwise. |
| **Archetype confidence (spec ±0.05 / −0.03)** | Apply only when `!archetypeLocked` and `archetypeConfidence < 0.85` and `!oscillationGuard`. |
| **Oscillation guard (≥3 distinct archetypes in last 5)** | Set `oscillationGuard = true`; pause **archetype** and **archetype_confidence** updates until user sets archetype explicitly in settings/onboarding. |
| **Unused `OSILLATION_THRESHOLD` (0.4)** | Either implement variance on last-N `face_prominence` / `text_size_ratio` as extra guard **or** remove constant; do not leave dead code. |

`source` may be **`onboarding`** when taste is set from first-run picker.

### 18.3 APIs

- `GET/PATCH /api/v1/creator/taste-model` — include new fields in serializer `mapCreatorTasteModelToContract.ts`.
- `POST /api/v1/creator/taste-model/reset` — reset to channel scrape baseline; clear selection-learned affinities (define which fields reset).

---

## 19. Job queue — BullMQ topology and orchestration

### 19.1 Queue name

`thumbnail-generation` (single queue, multiple **named** jobs) **or** separate queues per stage — prefer **single queue + job names** for simpler ops.

### 19.2 Recommended DAG

```mermaid
flowchart TD
  start[Job: hybrid_start] --> seg[segmentation_all_assets]
  seg --> place[build_placement_map]
  seg --> par_bg[background_flux_per_variant]
  place --> wait[wait_placement_bg]
  par_bg --> wait
  wait --> comp[composite_pre_coherence_per_variant]
  comp --> coh[coherence_per_variant]
  coh --> txt[text_render_per_variant]
  txt --> done[finalize_job]
```

**Note:** `background_flux_per_variant` may run as **four child jobs** or one job with internal parallelism — cap concurrency to respect rate limits.

### 19.3 BullMQ implementation pattern

- Use **FlowProducer** for parent/child jobs **or** a single orchestrator worker that calls stage functions sequentially with `job.updateProgress()`.
- **Idempotency:** each stage checks for existing storage keys before re-invoking paid APIs.

### 19.4 Progress mapping

| Progress % | Stage |
|------------|--------|
| 0–15 | Segmentation |
| 15–35 | Background + placement |
| 35–60 | Composite |
| 60–80 | Coherence |
| 80–95 | Text + exports |
| 100 | Complete |

Persist `ThumbnailGenerationJob.progress` + `currentStage` string.

### 19.5 Text render job payload (spec §16 naming fix)

The spec’s worker passes `colour_palette: colours` where `selectTextColours` returns an object. **Canonical payload:**

```typescript
interface TextRenderJobData {
  briefId: string
  variantId: string
  compositePostCoherenceKey: string
  placementMap: PlacementMap
  brief: ThumbnailBriefHybrid
  variant: { variantType: VariantType; textTemplateId: string }
  textColours: { primary: string; secondary: string; backing: string }
  dominantPalette: string[]  // for accents only
}
```

Orchestrator runs **four** passes (loop or four child jobs): one per `ThumbnailVariant`.

### 19.6 Migration from monolithic worker

1. Extract functions from `worker/stages/thumbnail-generation-job.ts` into `lib/thumbnail/hybrid/pipeline/*`.
2. Keep legacy path behind `THUMBNAIL_HYBRID_ENABLED=0`.
3. When flag on, enqueue BullMQ hybrid flow instead of inline compose.

---

## 20. API surface — full contract

All routes use existing **v1 auth**. Paths below follow spec; align with repo’s `project` id naming where needed.

| Method | Path | Request | Response |
|--------|------|-----------|----------|
| GET | `/api/v1/thumbnails/assets/:video_id` | — | `AssetSelectionResponse` |
| POST | `/api/v1/thumbnails/generate` | `{ video_id, foreground_assets[], background_source_id? }` | `{ job_id, estimated_seconds }` |
| GET | `/api/v1/thumbnails/job/:job_id` | — | `{ job_id, status, progress, current_stage, variants, error }` |
| GET | `/api/v1/thumbnails/:video_id` | — | `{ variants: ThumbnailVariant[] }` |
| POST | `/api/v1/thumbnails/:variant_id/select` | — | `{ ok, taste_model_updated }` |
| POST | `/api/v1/thumbnails/:variant_id/text` | `{ headline_text, sub_text? }` | `{ variant_id, updated_preview_url }` |
| POST | `/api/v1/thumbnails/:variant_id/text-template` | `{ text_template_id }` | `{ variant_id, updated_preview_url }` |
| GET | `/api/v1/thumbnails/:variant_id/download?format=youtube\|instagram\|linkedin` | — | binary |
| POST | `/api/v1/thumbnails/:brief_id/regenerate` | — | `{ job_id }` (enforce limit) |
| GET | `/api/v1/creator/taste-model` | — | `CreatorTasteModel` |
| PATCH | `/api/v1/creator/taste-model` | `Partial<CreatorTasteModel> & { pin_dimensions?: string[] }` | updated model |
| POST | `/api/v1/creator/taste-model/reset` | — | updated model |

**OpenAPI:** extend `docs/api/openapi-v1-thumbnails.yaml` when routes stabilize.

**Path alias:** `GET .../:video_id` — in this repo **`video_id` is the Project id** (source video). Document in OpenAPI description to avoid client confusion.

---

## 21. Error handling and fallback matrix

| Stage | Failure | Fallback | Log / `fallbackUsed` code |
|-------|---------|----------|---------------------------|
| SAM2 | API/timeout | rembg | `segmentation_sam2` |
| rembg | fail | full frame, provider none | `segmentation_none` |
| Flux bg | API fail | blur `background_source` frame | `background_generation` |
| QA person in bg | YES | retry strong negative → blur | `background_qa_retry`, `background_qa_blur` |
| Coherence | API fail | skip coherence | `coherence_skip` |
| Enhancement template | throw | skip template / drop shadow only | `template_render` |
| Text font missing | — | system sans | `text_font` |
| Job | stage elapsed > `THUMBNAIL_JOB_STAGE_TIMEOUT_MS` (90s default) | See [§21.1](#211-stage-timeout-and-partial-results) | `timeout_partial` |

Implement `withFallback` helper in `lib/thumbnail/hybrid/fallback/with-fallback.ts`.

### 21.1 Stage timeout and partial results (spec §17)

When a stage exceeds the timeout:

1. **Persist** `ThumbnailGenerationJob.error` with code `STAGE_TIMEOUT` and `currentStage` = last completed stage.
2. **`partialArtifactKeys` (Json):** safe keys only, e.g. `{ "segmentation": [...], "compositePreCoherence": null }` — never expose broken half-written files.
3. **UI:** show “Generation stalled” with **Retry**; allow download only of **complete** artifacts (e.g. if segmentation finished but Flux failed, show nothing or last good run per product).
4. **Do not** return 200 with empty variants — return job `failed` with structured error so clients can distinguish timeout vs validation error.

---

## 22. Frontend surfaces

1. **Asset selection screen:** horizontal scroll, 4 visible; actions **Subject** / **Background**; show disqualified frames greyed with reason tooltip.
2. **Generation progress:** poll `GET job` or SSE; show `current_stage` human labels.
3. **Review grid:** 2×2 four variants (existing phase5 doc).
4. **Text edit + template picker:** calls POST routes; optimistic UI with preview URL refresh.
5. **Download tabs:** youtube / instagram / linkedin.
6. **Regenerate** button with remaining count.

Cross-reference: `docs/thumbnails/phase5_selection_ui_execution_plan.md`.

---

## 23. Observability and operations

- **Metrics:** count + latency per stage; fal errors by code; $ estimate = sum(model pricing × calls).
- **Logs:** structured `{ briefId, variantType, stage, durationMs, fallbackUsed }`.
- **Alerts:** spike in `fallbackUsed=segmentation_none` or `background_generation` failures.

Use `lib/observability/thumbnail-events.ts` patterns.

---

## 24. Testing strategy

| Layer | Scope |
|-------|--------|
| Unit | prompt builders, placement map, EMA math, colour contrast |
| Integration | Prisma + storage mock + mocked fal |
| E2E | Staging: full flow with test project |
| Visual | Optional Percy/Chromatic on four variants |
| Cost | Soak test budget alarm |

---

## 25. Sprint execution plan (granular)

### Sprints 1–2 — Contracts, frames, headlines, taste DB

| Task ID | Task | Owner | Dependencies | Done when |
|---------|------|-------|--------------|-----------|
| S1-01 | ADR: fal vs Replicate, vision QA | Eng | — | ADR merged |
| S1-02 | Add `hybrid-v1` Zod schema + brief Json fields migration | Eng | S1-01 | Migration applied |
| S1-03 | UI frame classifier module + VideoFrame columns | Eng | — | Unit tests green |
| S1-04 | Wire classifier into frame extraction worker path | Eng | S1-03 | DB populated on new jobs |
| S1-05 | `GET assets` route + presigned previews | Eng | S1-04 | Manual curl OK |
| S1-06 | `loadVideoContentContext` + emotion map + `contentContextSnapshot` on brief | Eng | copy pipeline | Unit + integration tests |
| S1-06b | Strategy generator uses content-kit top title + §G.6 headline fallbacks | Eng | S1-06 | No placeholder strings |
| S1-07 | Taste model: template affinity columns + serializer | Eng | S1-02 | PATCH returns new fields |
| S1-08 | Display scoring compositeScore + optional scenicScore | Eng | S1-03 | API sorts frames |

**Gate:** Real headline text; UI frames filtered; `ThumbnailBrief` hybrid fields persisted.

### Sprints 3–4 — Segmentation, background, placement

| Task ID | Task | Dependencies | Done when |
|---------|------|--------------|-----------|
| S3-01 | `ThumbnailSegmentationResult` model + migration | S1-02 | DB |
| S3-02 | sam2-client + store masks | S3-01 | Mock integration |
| S3-03 | rembg fallback | S3-02 | Chain test |
| S3-04 | subject-enhance Sharp | S3-02 | Visual check |
| S3-05 | prompt-templates + builder + tests | — | Snapshot strings |
| S3-06 | generate-background Flux | S3-05 | One real image in dev |
| S3-07 | QA no-person | S3-06 | Retry path |
| S3-08 | build-placement-map + v_align fix | S3-02 | Golden JSON tests |

**Gate:** First segmented subject + first generated bg from taste.

### Sprints 5–6 — Composite, coherence, wiring

| Task ID | Task | Dependencies | Done when |
|---------|------|--------------|-----------|
| S5-01 | compositor pre-coherence | S3-08 | PNG output |
| S5-02 | enhancement template renderers | S5-01 | Per-template snapshots |
| S5-03 | LUT + vignette | S5-01 | — |
| S5-04 | mask + coherence + blend | S5-01 | Subject pixel test |
| S5-05 | BullMQ flow + progress | S5-04 | E2E flag path |
| S5-06 | Feature flag rollout hook | S5-05 | Legacy still works |

**Gate:** End-to-end hybrid job produces post-coherence image without text.

### Sprint 7 — Text, variants, exports

| Task ID | Task | Dependencies | Done when |
|---------|------|--------------|-----------|
| S7-01 | Fonts bundled + register | — | Render smoke |
| S7-02 | Eight text templates | S7-01 | — |
| S7-03 | selectTextColours | S7-01 | Contrast test |
| S7-04 | Default four VariantSpecs distinct | S3-06 | Visual review |
| S7-05 | Export formats + VariantRender | S7-02 | DB rows |
| S7-06 | POST text + text-template | S7-02 | UI hookup |

**Gate:** Four visually distinct variants with exports.

### Sprint 8 — Selection UX, learning, polish

| Task ID | Task | Dependencies | Done when |
|---------|------|--------------|-----------|
| S8-01 | Asset selection UI | S1-05 | UX review |
| S8-02 | EMA + oscillation merge | S1-07 | Unit tests |
| S8-03 | Regenerate limit | S5-05 | API test |
| S8-04 | Download + polish | S7-05 | Checklist |

**Gate:** Full creator journey on staging.

---

## Appendix A — Canonical TypeScript types

Mirror of spec (keep in sync with `lib/thumbnail/contracts/`). **Enums must align with Prisma** `ThumbnailArchetype`, `ThumbnailEmotionTarget`, `ThumbnailVariantType`.

```typescript
export type Archetype =
  | 'face_forward'
  | 'text_dominant'
  | 'split_panel'
  | 'cinematic_wide'
  | 'product_focus'
  | 'curiosity_gap'

export type EmotionTarget =
  | 'curiosity' | 'shock' | 'warmth' | 'hype' | 'authority'

export type VariantType =
  | 'safe' | 'bold' | 'curiosity_gap' | 'minimal'

export type ColourTemperature = 'warm' | 'neutral' | 'cool'

export type EnhancementTemplate =
  | 'hard_white_outline'
  | 'colour_glow'
  | 'drop_shadow'
  | 'rim_light'
  | 'speed_lines'
  | 'particle_burst'
  | 'vignette_clean'
  | 'cinematic_grade'
  | 'neon_outline'
  | 'halftone_bg'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface ForegroundAsset {
  asset_id: string
  asset_type: 'frame' | 'photo'
  storage_path: string
  role: 'primary_subject' | 'secondary_subject' | 'product'
  face_detected: boolean
}

/** GET /thumbnails/assets — uploaded photos list */
export interface PhotoAsset {
  photo_id: string
  preview_url: string
  storage_path: string
  score: number
  face_detected: boolean
  quality_warning?: string
}

export interface SubjectZone {
  asset_id: string
  x: number
  y: number
  width: number
  height: number
  scale: number
  h_align: 'left' | 'centre' | 'right'
  v_align: 'top' | 'centre' | 'bottom'
}

export interface TextZone {
  x: number
  y: number
  width: number
  height: number
  avoid_rects: Rect[]
  contrast_treatment: 'clean' | 'shadow' | 'outline' | 'backed'
}

export interface PlacementMap {
  canvas_width: 1280
  canvas_height: 720
  subject_zones: SubjectZone[]
  text_zone: TextZone
  quiet_zones: Rect[]
  face_exclusion_rects: Rect[]
}

export interface VariantSpec {
  variant_type: VariantType
  archetype_override?: Archetype
  enhancement_templates: EnhancementTemplate[]
  text_template_id: string
  colour_temperature_override?: ColourTemperature
  contrast_override?: 'low' | 'medium' | 'high'
}

export interface ThumbnailBriefHybrid {
  brief_id: string
  video_id: string
  creator_id: string
  created_at: string
  headline_text: string
  sub_text?: string
  emotion_target: EmotionTarget
  topic_tags: string[]
  archetype: Archetype
  face_prominence: number
  text_size_ratio: number
  colour_temperature: ColourTemperature
  contrast_level: 'low' | 'medium' | 'high'
  font_family: string
  font_weight: 'regular' | 'bold' | 'black'
  enhancement_templates: EnhancementTemplate[]
  foreground_assets: ForegroundAsset[]
  background_source?: string
  placement_map?: PlacementMap
  variants: VariantSpec[]
  /** Snapshot at brief creation; prefer `ThumbnailVariant.fluxSeed` per variant in DB */
  variant_seeds?: Record<VariantType, number>
  /** Copied from taste model at job start — do not read live taste for background gen */
  dominant_palette_snapshot: string[]
}
```

---

## Appendix B — Background prompt template keys

Keys from spec (implement exactly as dictionary keys in `prompt-templates.ts`):

- `face_forward_curiosity`, `face_forward_hype`, `face_forward_shock`, `face_forward_authority`
- `text_dominant_warm`, `text_dominant_cool`
- `cinematic_wide_curiosity`, `cinematic_wide_authority`
- `product_focus_neutral`, `product_focus_warm`
- `curiosity_gap_mystery`
- `split_panel_contrast`
- `gaming_hype`
- `education_authority`

`buildBackgroundPrompt` appends taste/emotion/placement/palette segments; `BACKGROUND_NEGATIVE_PROMPT` is constant.

---

## Appendix C — Enhancement and text template inventories

### Enhancement templates (deterministic)

Spec + compositor split:

- Pre-subject (examples): `colour_glow`, `speed_lines`, `particle_burst`, halftone background elements.
- Post-subject: `hard_white_outline`, `drop_shadow`, `rim_light`, `neon_outline`, `vignette_clean`, `cinematic_grade`.

Maintain `TEMPLATE_SPLIT` map in `composite-pre-coherence.ts`.

### Text templates (user-selectable ids)

1. `bold_bottom_bar`  
2. `clean_floating_left`  
3. `split_colour_word`  
4. `large_number_callout`  
5. `minimal_clean`  
6. `question_format`  
7. `stacked_contrast`  
8. `emoji_accent`  

Each entry in `TEXT_TEMPLATES` includes: `id`, `name`, `description`, `archetype_affinity[]`, `emotion_affinity[]`, `render(ctx, config)`.

### Minimum “six renderers” milestone (spec sprint §18 wording)

The external plan asks for **six** enhancement renderers before the full enum is complete. **Ship these first** (all deterministic, Node):

1. `hard_white_outline`  
2. `colour_glow`  
3. `drop_shadow`  
4. `speed_lines`  
5. `particle_burst`  
6. `vignette_clean` **plus** `cinematic_grade` as LUT pass in compositor (counts as one “grade” feature pair with vignette)

Remaining: `rim_light`, `neon_outline`, `halftone_bg` — next milestone; use [§14.4](#144-enhancement-alias-map-spec-9-vs-4-enum-drift) aliases until then.

---

## Appendix D — Module manifests (files and exported functions)

Each path is under `lib/thumbnail/hybrid/` unless noted. Implement in this order within each sprint so imports resolve.

### D.1 `segmentation/sam2-client.ts`

| Export | Signature (conceptual) | Notes |
|--------|-------------------------|-------|
| `segmentWithSam2` | `(input: { imageUrl: string; multimaskOutput?: boolean }) => Promise<Sam2Result>` | Normalize fal response → `imageUrl`, `maskUrl`, `boundingBox` |
| `sam2WithPointPrompt` | `(imageUrl, point: { x: number; y: number }) => Promise<Sam2Result>` | Retry path |

`Sam2Result`: `{ maskedImageUrl: string; maskUrl: string; boundingBox: Rect }`.

### D.2 `segmentation/segment-asset.ts`

| Export | Notes |
|--------|-------|
| `segmentForegroundAsset` | Loads presigned URL for `storage_path`, calls SAM2, uploads PNGs, writes `ThumbnailSegmentationResult` |
| `segmentAllForegroundAssets` | `Promise.all` over `brief.foregroundAssets`; fail-soft per asset with fallback chain |

### D.3 `segmentation/rembg-fallback.ts`

| Export | Notes |
|--------|-------|
| `segmentWithRembg` | Buffer in → alpha out → upload; same DB shape as SAM2 |
| `assessMaskQuality` | `(mask: Buffer, width: number, height: number) => { areaRatio: number; holeScore: number }` |

### D.4 `segmentation/subject-enhance.ts`

| Export | Notes |
|--------|-------|
| `enhanceSubjectPng` | `(maskedPngBuffer: Buffer) => Promise<Buffer>` | Brightness 1.12, contrast 1.08, sharpness 1.3, red channel ×1.05 on RGB only; alpha unchanged |

### D.5 `segmentation/face-boxes.ts`

| Export | Notes |
|--------|-------|
| `detectFacesInMaskedPng` | Returns `Rect[]` in **image pixel coordinates** of masked PNG (before resize to subject zone) |

### D.6 `background/build-background-prompt.ts`

| Export | Notes |
|--------|-------|
| `buildBackgroundPrompt` | As spec §7; args struct `BackgroundPromptConfig` |
| `BACKGROUND_NEGATIVE_PROMPT` | Constant string |
| `mergePromptSegments` | `(baseTemplate: string, dynamic: string) => string` — trim + join with `, ` |

### D.7 `background/generate-background.ts`

| Export | Notes |
|--------|-------|
| `generateBackgroundForVariant` | `(brief, variantSpec, templateKey, subjectPlacement, seed) => Promise<{ storageKey: string }>` |
| `generateBackgroundWithRetry` | Wraps QA failure → stronger negative / blur fallback |

### D.8 `placement/build-placement-map.ts`

| Export | Notes |
|--------|-------|
| `buildPlacementMap` | Full implementation of archetype layouts + `text_size_ratio` / `face_prominence` scaling |
| `deriveQuietZonesFromLayout` | Initial rects opposing text zone; v2 may sample bg edges |

### D.9 `composite/composite-pre-coherence.ts`

| Export | Notes |
|--------|-------|
| `compositePreCoherence` | `(input: CompositeInput) => Promise<Buffer>` | Returns buffer + optional side-effect upload |
| `splitEnhancementOrder` | `(templates: EnhancementTemplate[]) => { pre: EnhancementTemplate[]; post: EnhancementTemplate[] }` |

### D.10 `coherence/run-coherence.ts`

| Export | Notes |
|--------|-------|
| `buildMaskedCompositeForCoherence` | Black rectangles over `subject_zones` |
| `runFluxImg2ImgCoherence` | fal call; strength default 0.25 |
| `blendCoherenceWithOriginalSubjects` | See [Appendix F](#appendix-f--coherence-blend-sharp-step-by-step) |

### D.11 `text/render-text-layer.ts`

| Export | Notes |
|--------|-------|
| `renderTextLayer` | Returns PNG buffer full canvas |
| `pickTextColoursFromComposite` | Wraps zone extract + WCAG |

### D.12 `pipeline/run-hybrid-variant-pipeline.ts`

| Export | Notes |
|--------|-------|
| `runHybridPipelineForBrief` | Orchestrator callable from worker (single process) OR enqueue sub-jobs |
| `loadBriefHybridOrThrow` | DB → Zod parse |

### D.13 Worker entry

| Path | Responsibility |
|------|----------------|
| `worker/stages/thumbnail-hybrid-job.ts` (new) | BullMQ consumer: calls `runHybridPipelineForBrief` or dispatches flow |
| `worker/stages/thumbnail-generation-job.ts` (existing) | Remains for legacy; branch on `THUMBNAIL_HYBRID_ENABLED` at start |

---

## Appendix E — UI frame classifier (numeric specification)

Default constants (tune per QA on 50+ labeled frames):

| Constant | Default | Meaning |
|----------|---------|---------|
| `UI_FRAME_THRESHOLD` | `0.65` | Combined score above → `is_ui_frame` |
| `TOP_STRIP_HEIGHT_RATIO` | `0.10` | Top band for browser chrome heuristic |
| `CANNY_LOW`, `CANNY_HIGH` | `50`, `150` | Canny edges |
| `H_LINE_KERNEL_W`, `H_LINE_KERNEL_H` | `40`, `1` | Horizontal morphology kernel |

Combined score (spec):

`score = top_edge_density * 0.35 + full_edge_density * 0.30 + h_line_density * 0.35`

**Optional fifth term (spec §5 `colour_std` — see [§10.10](#1010-ui-classifier--colour_std-term-spec-5)):**  
`uiScore = clamp(score + w_colour * normalize(colour_std), 0, 1)` with `w_colour = 0.05` **or** omit `colour_std` entirely after A/B.

**Display score** (non-UI frames only):

`final = sharpness * 0.30 + face_score * 0.40 + lighting * 0.30`

- `sharpness`: `min(laplacian_variance / 500, 1.0)`
- `face_score`: `min(face_count * 0.4, 0.8)` (cap at 0.8 for multi-face)
- `lighting`: `clamp(1 - clipped_highlights*2 - deep_shadows*1.5, 0, 1)` with histogram bins as in spec

**Persistence:** write `isUiFrame`, `disqualified`, `disqualifyReason: 'ui_frame'`, component scores to `VideoFrame` for analytics.

---

## Appendix F — Coherence blend (Sharp step-by-step)

Goal: `output = coherence_bg ⊕ original_subjects` (subject pixels identical to pre-coherence composite subject layer).

**Recommended implementation (works without per-pixel custom shader):**

1. **Load** `original` = `composite_pre_coherence` buffer (1280×720 RGBA).
2. **Build subject alpha mask** at canvas size:
   - Start from empty transparent canvas.
   - For each `subject_zone`, place the **segmentation mask** resized to `(zone.width, zone.height)` at `(zone.x, zone.y)` using `blend: 'add'` on alpha **or** draw binary rect if mask warp deferred to v2.
   - v1 rectangle fallback: filled white RGBA rect with feather optional (Gaussian on mask only).
3. **Produce** `coherence` = download img2img result, resize 1280×720.
4. **Composite:**
   - `base = coherence`
   - `subjectLayer = extractRegion(original, subjectMask)` using Sharp: `original.extract` per zone is wrong globally — instead: `sharp(original).composite([{ input: maskAsAlpha, blend: 'dest-in' }])` pattern:
     - Clone `original` to buffer A.
     - Apply mask so buffer A has pixels only where subject; elsewhere transparent.
   - `final = sharp(coherence).composite([{ input: subjectLayer, blend: 'over' }])`.

**Validation:** sample random pixels inside face bbox from `final` vs `original`; max delta ≤ compression tolerance (e.g. 2 on 8-bit) or exact match if PNG lossless.

---

## Appendix G — Content kit and transcript wiring

### G.1 Data sources (spec §3 `ExistingTranscriptData` + `ExistingContentKit`)

| Signal | Spec field | Typical source in repo | Use in hybrid brief |
|--------|------------|-------------------------|---------------------|
| Full transcript | `full_transcript` | AssemblyAI / transcript job | Strategy LLM context, length limits |
| Topic tags | `topic_tags` | Transcript analysis job | `topicTags` + §12.5 background prompt |
| Chapter titles | `chapter_titles[]` | Chapter job | `contentContextSnapshot`; optional **subText** candidate (first chapter title) or prompt hint only |
| Key moments | `key_moments[]` (timestamp + description) | Moments job | Strategy hints; optional **subText** (“Highlight at 2:30”) — product gated |
| Detected emotion | `detected_emotion` (string) | Transcript/tone job | Map → `ThumbnailEmotionTarget` ([§G.4](#g4-emotion-string--enum-mapping)) |
| Ranked titles | `generated_titles[]` | Content kit / copy | `headlineText` ← **index 0** |
| Description | `generated_description` | Content kit | Not rendered as pixels; may inform **subText** or strategy only |
| Chapters (structured) | `generated_chapters` | Content kit | Same as chapter titles / structure for hints |

### G.2 `VideoContentContext` (canonical type)

```typescript
interface VideoContentContext {
  topTitle: string | null
  topicTags: string[]
  chapterTitles: string[]
  keyMoments: { timestampMs: number; description: string }[]
  /** Raw string from upstream before mapping */
  detectedEmotionRaw: string | null
  /** Mapped enum; always set (default curiosity) */
  emotionTarget: ThumbnailEmotionTarget
  generatedDescription: string | null
}
```

Implement `loadVideoContentContext(projectId): Promise<VideoContentContext>` in `lib/thumbnail/trackb/video-content-context.ts`.

### G.3 Implementation steps

1. Query latest successful `JobOutput` rows for the `projectId` (transcript, copy, analysis, chapters, moments — match existing `thumbnail-generation-job.ts` patterns).
2. Build `VideoContentContext`; pass into `strategy-generator.ts`.
3. **Headline:** if `topTitle` present, use as primary headline (then apply §6.4 word limit). LLM may **not** override with placeholders.
4. Persist **`contentContextSnapshot`** on `ThumbnailBrief` (subset of JSON-safe fields) for audit.

### G.4 Emotion string → enum mapping

Normalize `detectedEmotionRaw` lowercase; substring / keyword match:

| If raw contains | Map to |
|-----------------|--------|
| shock, surprise, wow | `shock` |
| warm, cozy, friendly | `warmth` |
| hype, energy, excited | `hype` |
| authority, expert, professional | `authority` |
| curious, mystery, question | `curiosity` |
| (no match) | `curiosity` (default) |

Allow strategy LLM to **suggest** `emotionTarget` only when `detectedEmotionRaw` is null; validate against enum before persist.

### G.5 `sub_text` sourcing (resolves content kit gap)

**Priority order:**

1. Explicit user / strategy override string.  
2. Short line derived from **first key moment description** (trim to ~40 chars) if product wants “hook” sublines.  
3. First **chapter title** if different from headline.  
4. Omit `sub_text`.

Never dump full `generated_description` into thumbnail text without truncation.

### G.6 Fallback order for headline

1. Content kit / copy `generated_titles[0]`  
2. LLM headline from transcript (`VideoContentContext`)  
3. Sanitized **project title**  
4. Never emit `Test-v*`, `placeholder`, or empty string

---

## Appendix H — Prisma migration runbook

Execute in **one deploy** or split with backward compatibility:

1. **Add nullable columns** to `VideoFrame`, `ThumbnailVariant`, `ThumbnailGenerationJob`, `CreatorTasteModel` — deploy app that ignores them.
2. **Create** `ThumbnailSegmentationResult` model — deploy.
3. **Backfill** (optional): set `disqualified = false` for existing frames; run classifier async job if historical data matters.
4. **Add required constraints** (non-null) only after backfill — second migration if needed.
5. **Generate** Prisma client; fix TypeScript compile errors in worker.
6. **Run** staging E2E before production.

**Rollback:** migrations down only if no hybrid jobs in progress; otherwise leave columns unused.

---

## Appendix I — Security and authorization

| Check | Where |
|-------|--------|
| `userId` on job matches session | Every API route |
| `foreground_assets` / `background_source` belong to same `projectId` and `userId` | `POST generate` |
| Presigned URLs for segmentation: **short TTL** (15–60 min), **read-only** | SAM2 input |
| Variant text edit: only owner of `ThumbnailVariant.userId` | POST text routes |
| Rate limit `regenerate` and fal calls per user | Middleware or BullMQ rate limiter |
| Do not log full prompts with PII | Redact headline in logs if needed |

---

## Appendix J — Spec cross-check resolution index

Every gap identified against `THUMBNAIL_ARCHITECTURE.md` is **resolved in-body** (this appendix is a **lookup table** only).

| Topic | Where covered |
|-------|----------------|
| Transcript + content kit fields (`chapter_titles`, `key_moments`, `detected_emotion`, description) | [Appendix G](#appendix-g--content-kit-and-transcript-wiring) §G.1–G.5 |
| Emotion string → `ThumbnailEmotionTarget` | [Appendix G §G.4](#g4-emotion-string--enum-mapping) |
| Brief: 7 words, fonts, weights, `fluxSeed`, `dominantPaletteSnapshot` | [§6.2](#62-field-mapping-spec--prisma), [§6.4](#64-contract-validation-closes-spec-4-gaps) |
| `PhotoAsset`, suggestions, `colour_std`, `split_panel` validation | [§10.8](#108-photoasset-type-spec-5)–[§10.11](#1011-archetype--split_panel-asset-validation) |
| SAM2 body + response adapter + storage under `briefId` | [§11.3](#113-sam2-invocation), [§8](#8-storage-and-cdn-key-conventions) |
| `topic_tags` in prompt, cost budget (8 Flux calls baseline), Flux + QA envs | [§12.5](#125-topic_tags-in-the-dynamic-prompt-spec-7-bug)–[§12.8](#128-pinned-model-ids-and-flux-slugs), [§9](#9-environment-variables) |
| `bottom_bar` text zone, face rect math | [§13.5](#135-buildtextzone--bottom_bar-spec-8-bug), [§13.6](#136-face-exclusion-rects--coordinate-translation-spec-8-bug) |
| Enhancement split, alias map, `draw_star`, RNG seed, PNG intermediate | [§14.3](#143-template-ordering)–[§14.8](#148-runtime-choice) |
| Coherence fal params | [§15.4](#154-pinned-coherence-api-parameters-spec-10) |
| Text: WCAG contrast, `TextRenderConfig`, `canvas-utils`, emoji font, template affinities | [§16.2](#162-module-layout)–[§16.7](#167-template-affinities-in-product) |
| Taste: precedence table, `onboarding`, `OSILLATION_THRESHOLD` | [§18.2](#182-ema-updates-from-selection) |
| DB: `regeneratedFromId`, `scenicScore`, `VideoFrame.source`, single job model | [§7.1](#71-extend-videoframe), [§7.4](#74-extend-thumbnailvariant), [§7.7](#77-single-job-record-vs-spec-thumbnail_jobs-table) |
| API: `video_id` = project id | [§20](#20-api-surface--full-contract) |
| Job: `TextRenderJobData`, four variant passes | [§19.5](#195-text-render-job-payload-spec-16-naming-fix) |
| Stage timeout + partial artifacts | [§21.1](#211-stage-timeout-and-partial-results-spec-17) |
| Sprint “six renderers” | [Appendix C](#appendix-c--enhancement-and-text-template-inventories) (minimum milestone) |
| Four-variant distinctness | [§17.1](#171-variant-specs) |

**Known bugs in the *external* PDF (do not replicate — implement this blueprint):** original `buildBackgroundPrompt` omitted `topic_tags`; original sample worker ran placement without segmentation; original cost line mixed 4 vs 16 Flux calls — see [§12.6](#126-cost--call-budget-reconciles-spec-19-ambiguity).

---

## Document maintenance

When the hybrid pipeline ships or changes:

1. Update `ARCHITECTURE_ALIGNMENT.md` with file-level pointers.
2. Keep `implementation_gap_notes.md` as the delta log vs this blueprint.
3. Bump **schema version** on any contract change.
4. When `THUMBNAIL_ARCHITECTURE.md` changes, diff against Appendix J index and update sections above.

---

*End of blueprint.*
