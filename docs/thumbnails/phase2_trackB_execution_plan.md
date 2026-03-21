# Phase 2 (Track B) — Video Pipeline & Strategy Generator (Execution Plan)

This document turns `docs/thumbnails/build_plan_full.md` Phase 2 into an implementation-ready plan for this codebase.

## Goals

1. Implement Track B end-to-end:
   - trigger after transcript readiness
   - candidate frame extraction (two-pass + dedupe + cap)
   - 5D frame scoring + evidence persistence
   - uploaded-photo ingestion + quality flags
   - single-call strategy generator -> validated `ThumbnailBrief`
   - confidence-based variant selection logic
2. Keep strict compatibility with architecture contracts:
   - `ThumbnailBrief` runtime validation
   - exactly 4 persisted variant types (`safe`, `bold`, `curiosity_gap`, `minimal`)
3. Minimize rework:
   - stage-by-stage rollout with test gates and idempotency.

---

## Phase 2 Implementation Order

## 0) Preconditions / Hard Dependencies

Before coding Track B:

1. Confirm Track A outputs are available for strategy input:
   - `creator_taste_models` populated
   - channel scrape jobs stable/retryable
2. Confirm transcript is persisted in existing job output pipeline:
   - transcript payload can be fetched deterministically by `jobId`.
3. Confirm worker queue + Redis are stable in Node runtime.

Do not start 2.5 strategy generation before 2.2/2.3 data is queryable.

---

## 1) Stage Triggering (2.1)

### Wiring note (repo)

- Track B reads transcript/analysis from **`JobOutput` on the main process job first** (`pipelineRootFor` null), then falls back to the artifact root job — see `worker/stages/thumbnail-generation-job.ts`.
- **`prepareFrames`** still fills `project.candidateFrames` for the legacy listing/resolve path; Track B does its own scene+audio extraction in `thumbnail-generation-job` (two pipelines by design).
- To avoid **duplicate thumbnail systems** in `processJob`, set `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true` and rely on `ThumbnailGenerationJob` (Track B/C).
- **`THUMBNAIL_REQUIRE_TRANSCRIPT=true`**: fail thumbnail generation when no transcript exists (no empty fallback). Default is permissive for dev.

### Objective
Trigger Track B once transcript is ready, asynchronously and retryably.

### Implementation
1. Insert a Track B stage boundary into worker pipeline after transcript + analysis outputs exist.
2. Add idempotency guard:
   - reruns should not create duplicate frame/photo/brief artifacts.
3. Add stage status/progress updates for observability.

### Files likely touched
1. `worker/job-worker.ts`
2. `worker/stages/*` (new Track B stage files)
3. `prisma/schema.prisma` (if stage bookkeeping fields are needed)

### Acceptance gate
1. Track B starts only after transcript exists.
2. Failed Track B stage can be retried without duplicated canonical rows.

---

## 2) Candidate Frame Extraction (2.2)

### Objective
Create a diverse, capped frame pool using two-pass extraction.

### Implementation
1. Pass 1 (structural):
   - FFmpeg scene detection (`~0.4` threshold)
   - one frame per boundary
2. Pass 2 (audio peaks from transcript):
   - derive markers from transcript tokens ("look", "wait", "actually", exclamation patterns, etc.)
   - one frame near each marker
3. Merge + dedupe:
   - remove frames within ~2 seconds
   - tie-break by pre-score quality metrics
4. Cap at 120 candidates.
5. Persist candidates in `video_frames` with source metadata.

### Data shape to persist (minimum)
1. `timestamp_ms`
2. `storage_path`
3. `source` (`scene`, `audio_peak`, etc.)
4. `userId` / ownership linkage

### Files likely touched
1. `worker/stages/prepare-frames.ts` or new `worker/stages/trackb-candidate-frames.ts`
2. `lib/thumbnails/*` / FFmpeg helpers
3. `prisma/schema.prisma` (extend frame evidence columns if needed)

### Acceptance gate
1. Candidate pool is mixed-source, deduped, and <= 120.
2. Re-running the stage for same job does not multiply rows.

---

## 3) Frame Scoring Engine (2.3)

### Objective
Score candidates with 5 dimensions and disqualification rules, store evidence.

### Scoring requirements (doc exact)
1. Face quality (0.30)
2. Sharpness (0.20)
3. Lighting (0.20)
4. Composition (0.15)
5. Audio energy proximity (0.15)

### Algorithm anchors (must match initial architecture intent)
1. Face quality:
   - compute as `face_area_ratio * expression_score` baseline
   - penalize occluded/blurred faces
2. Sharpness:
   - Laplacian variance
   - normalize score over candidate set
3. Lighting:
   - histogram-based clipping analysis
   - penalize blown highlights and crushed shadows
4. Composition:
   - rule-of-thirds reward
   - dead-center symmetry penalty
5. Audio energy:
   - transcript marker proximity bonus within +-3s (`+0.3`)

### Required disqualifications/penalties
1. Sharpness below 20th percentile cutoff
2. Face blur/occlusion penalties
3. Highlight/shadow clipping penalties
4. Dead-center symmetry penalty
5. Audio marker proximity bonus (+0.3 within +-3s)

### Persistence requirements
Store all sub-scores and reasons, not just final score.

### Files likely touched
1. New scoring module: `lib/thumbnail/scoring/*`
2. Worker stage: `worker/stages/trackb-score-frames.ts`
3. Prisma schema updates for per-dimension evidence fields

### Acceptance gate
1. Query can deterministically fetch top-5 scored frames + evidence fields.
2. Cutoff logic is reproducible for same inputs.

---

## 4) Uploaded Photo Handling (2.4)

### Objective
Integrate uploaded photos into the same strategy asset pool.

### Implementation
1. Accept up to 10 photos/video (JPEG/PNG/WEBP).
2. Store in:
   - `/creator/{creator_id}/video/{video_id}/photos/`
3. Run quality checks:
   - face detect
   - sharpness
   - flag quality warnings, do not reject by default
4. Inject into scoring/selection pool with base score `0.85`.
5. Persist in `video_photos`.

### Files likely touched
1. Upload APIs under `app/api/projects/*` (or new photo endpoints)
2. Worker stage for photo analysis
3. Prisma `video_photos` model extension

### Acceptance gate
1. Presence/absence of photos changes selected strategy inputs.
2. Warnings are visible in persisted data.

---

## 5) Strategy Generator (2.5)

### Objective
Generate a valid `ThumbnailBrief` via one LLM call using fully assembled inputs.

### Inputs (must include)
1. Top-5 scored frames + metadata
2. Title candidate + topic tags + chapter titles
3. Key moments
4. `CreatorTasteModel` JSON
5. Photo presence/metadata

### Transcript source-of-truth (non-negotiable)
1. Use existing AssemblyAI-derived outputs already in pipeline.
2. Do not create a parallel transcript provider/format for Track B.
3. Track B consumes current transcript + chapter + key-moment artifacts as canonical inputs.

### Generation requirements
1. Single call, JSON-only output
2. Runtime validation against `ThumbnailBrief` contract
3. Enforce headline constraints:
   - punchy
   - <= 7 words
   - aligned with taste model style

### Persistence requirements
Persist all `ThumbnailBrief` contract fields including archetype/rendering params and frame IDs.

### Contract parity requirements (must not drift)
The generated/persisted brief payload must remain compatible with the shared contract decisions:
1. Identity fields:
   - `brief_id`, `video_id`, `creator_id`, `created_at`
2. Content fields:
   - `headline_text`, `sub_text?`, `emotion_target`, `topic_tags`
3. Style fields:
   - `archetype`, `face_prominence`, `text_size_ratio`, `colour_temperature`, `contrast_level`, `font_weight`
   - include `font_family` where available in your schema/model evolution
4. Asset fields:
   - `primary_frame_id`, `secondary_frame_id?`
   - `use_uploaded_photo`, `photo_id?` when photo path is selected
5. Variants:
   - `variants[]` with exactly 4 allowed type values

If current DB schema names differ (camelCase vs snake_case), maintain exact semantic equivalence and deterministic mapping at boundaries.

### Files likely touched
1. New module: `lib/thumbnail/strategy/generate-brief.ts`
2. Contract parser/guard reuse from `lib/thumbnail/contracts/ThumbnailBrief.ts`
3. Worker stage: `worker/stages/trackb-generate-brief.ts`

### Acceptance gate
1. Every successful strategy stage persists a contract-valid brief.
2. Invalid model output fails loudly with clear job error.

---

## 6) Variant Selection Logic by Confidence (2.6)

### Objective
Derive variant strategy from archetype confidence while preserving fixed persisted type set.

### Implementation
1. Confidence bucket logic:
   - > 0.8 high
   - 0.5-0.8 medium
   - < 0.5 low
2. Apply bucket-specific on-brand/contrast/experimental mix policy exactly:
   - High confidence (`>0.8`):
     - 2 on-brand variants: `safe` + `safe-bold equivalent mapping`
     - 1 contrast variant
     - 1 experimental variant
   - Medium confidence (`0.5-0.8`):
     - 1 on-brand
     - 2 contrast
     - 1 experimental
   - Low confidence (`<0.5`):
     - one each: `safe`, `bold`, `curiosity_gap`, `minimal`
3. Always persist exactly these 4 types:
   - `safe`, `bold`, `curiosity_gap`, `minimal`

### Required deterministic mapping note
Because persisted type set is fixed, define and version an internal deterministic mapper:
1. `safe-bold equivalent` behavior must map to persisted `bold` while preserving "on-brand" intent metadata.
2. Store mapping evidence (e.g. in brief/variant metadata or audit payload) so selection-learning can trace why a variant was classified as on-brand/contrast/experimental.
3. Tie-breakers (when multiple candidates qualify) must be deterministic.

### Files likely touched
1. `worker/stages/thumbnail-generation-job.ts` (or Track B brief-to-variants mapping module)
2. `lib/thumbnail/contracts/ThumbnailBrief.ts` validation use

### Acceptance gate
1. Persisted variants are always exactly 4 and valid type set.
2. Confidence bucket decisions are deterministic.

---

## Cross-Cutting Compliance Checklist (must-have)

1. **Runtime contract validation**
   - Validate Track B boundaries using shared contracts.
2. **Idempotency**
   - Stage retries do not duplicate canonical rows.
3. **Observability**
   - Stage-level status/progress/error is persisted.
4. **Determinism**
   - Dedupe/scoring tie-breakers are deterministic.
5. **Cost/performance caps**
   - frame cap 120, strategy input cap top-5.
6. **No silent corruption**
   - invalid payloads fail job stage with explicit error.

---

## Recommended Milestones

## M1: Track B skeleton + trigger
1. Add stage boundaries and status wiring.
2. Add no-op stubs with deterministic outputs.
3. Confirm async/retry flow end-to-end.

## M2: Candidate extraction + persistence
1. Implement 2-pass extraction, dedupe, cap.
2. Persist candidate rows + source fields.
3. Verify frame reproducibility.

## M3: Scoring + top-5 query
1. Implement 5D scoring.
2. Persist all evidence fields.
3. Add query helper for top-5 retrieval.

## M4: Photos + strategy generator
1. Add photo ingestion/flags.
2. Build strategy prompt inputs.
3. Persist validated `ThumbnailBrief`.

## M5: Confidence-based variant logic
1. Implement 2.6 mapping.
2. Ensure exactly 4 allowed variant types.

---

## Test Plan for Phase 2

1. Trigger test:
   - transcript-ready -> Track B starts
2. Extraction test:
   - mixed-source candidates, <= 120, deduped
3. Scoring test:
   - all 5 dimensions and penalties persisted
4. Photo test:
   - with/without photo changes top-5 inputs
5. Strategy test:
   - valid `ThumbnailBrief`, <=7-word headline
6. Variant logic test:
   - confidence bucket influences mix
   - persisted type set remains exactly 4 allowed values

---

## Out of Scope in this file

1. Track C deterministic compositor details (Phase 3).
2. Full UI selection/regenerate UX (Phase 5).
3. Cold-start picker and explicit preference panel (Phase 6).

This execution plan is only for Phase 2 Track B compliance and sequencing.

