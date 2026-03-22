# Thumbnail Feature Build Plan (Complete) — aligned to `thumbnail_feature_plan.docx`

This document is an end-to-end implementation roadmap to replace the current thumbnail pipeline with the architecture defined in `thumbnail_feature_plan.docx`.

**Non-technical / onboarding overview (flow + architecture, no implementation blueprint):** [`thumbnail_system_overview.md`](thumbnail_system_overview.md)

## What this plan implements

1. **Shared contract**: `ThumbnailBrief` (breaking-change boundary), `CreatorTasteModel`, strict `ThumbnailVariant` types.
2. **Three-track architecture**:
   - **Track A**: channel ingestion + taste model inference (recency-weighted).
   - **Track B**: video pipeline + frame extraction + 5D scoring + transcript-driven strategy generator (single-call JSON brief).
   - **Track C**: deterministic compositor + text renderer in code + LUT grading + optional background extension (background-only, gated).
3. **Variant generation**: exactly **4 variants** per brief with types:
   - `safe`, `bold`, `curiosity_gap`, `minimal`
4. **Selection & learning loop**:
   - selection logging
   - EMA update (`alpha=0.3`)
   - archetype lock rule after 3 consistent selections
   - soft-negative abandonment logging
   - explicit overrides never overwritten
   - oscillation detection after ~10 videos (stop learning / fallback)
5. **API contracts + DB persistence**:
   - new `/api/v1/thumbnails/...` endpoints
   - new taste-model endpoints
   - new Prisma tables for briefs, variants, taste models, frames, photos
6. **Cold-start onboarding** (10+ videos / <10 videos / zero videos).
7. **Performance and risk mitigations** from the doc (quota caching, FFmpeg worker queue, vision cost caps, contrast gates, background extension QA).

---

## Conventions used in this plan

- **Acceptance criteria** are explicit “Definition of Done” checks.
- **Quality gates** must be enforced at boundaries (contract validation, text rendering, contrast, AI enhancement scoping).
- **Internal tool first** rollout is required by the doc (feature-flag the new composer/selection flow).

### Architecture vs spec (living audit)

- **`docs/thumbnails/ARCHITECTURE_ALIGNMENT.md`** — three-track mapping, intentional differences, backlog.
- **`docs/thumbnails/hybrid_pipeline_implementation_blueprint.md`** — full hybrid pipeline (SAM2/Flux/coherence/code text): file manifests, migrations, APIs, BullMQ DAG, per-stage acceptance criteria. Use this when implementing or extending that architecture.

### Execution plan documents (deep dives)

- Phase 1 (Track A): `docs/thumbnails/phase1_trackA_implementation_checklist.md`
- Phase 2 (Track B): `docs/thumbnails/phase2_trackB_execution_plan.md`
- Phase 3 (Track C): `docs/thumbnails/phase3_trackC_execution_plan.md`
- **Phase 4 (Integration): `docs/thumbnails/phase4_integration_execution_plan.md`** — API §7, hybrid job `download_url`, staging gate, cutover, risks
- **Phase 5 (Selection UI): `docs/thumbnails/phase5_selection_ui_execution_plan.md`** — 2×2 labeled grid, regen cap, inline edit, download tabs, job UX, learning UX
- **Spec vs code notes: `docs/thumbnails/implementation_gap_notes.md`** — scoring heuristics, background-extension stub, explicit_pref scope, operational limits

---

## Phase 0 — Foundations (Week 1)

### 0.1 Define + validate the shared contracts (breaking boundary)
Tasks:
1. Implement backend module: `thumbnail/contracts/ThumbnailBrief.ts`
2. Implement backend module: `thumbnail/contracts/CreatorTasteModel.ts`
3. Implement backend runtime validation for:
   - `ThumbnailBrief` shape
   - `variants[]` must be from: `['safe','bold','curiosity_gap','minimal']`
   - `emotion_target` must be from: `curiosity|shock|warmth|hype|authority`
   - archetype must be from launch enum
4. Add schema version field (or explicit schema name) so any future contract change is deliberate.

Acceptance criteria:
- Any Track A/B/C boundary failure results in a failed job with a clear error (no silent corruption).

### 0.2 Add persistent storage models (DB) per doc
Tasks:
1. Extend Prisma schema with tables (new rows only):
   - `creator_taste_models`
   - `thumbnail_briefs`
   - `thumbnail_variants`
   - `video_frames`
   - `video_photos`
2. Ensure you can query efficiently:
   - top-scored frames per brief
   - 4 variants per brief
   - selection history per creator and brief (for EMA + divergence logic)

Acceptance criteria:
- DB supports reconstruction of: `brief → 4 variants → where images came from → headline text → selection signals`.

### 0.3 Generation job state machine
Tasks:
1. Add a persistent state model for thumbnail generation jobs:
   - `queued → extracting_frames → scoring → generating_brief → composing → complete | failed`
2. Store:
   - `progress` and `estimated_seconds_remaining` (optional but recommended)
   - `error` string on failure
   - `variants[]` when complete

Acceptance criteria:
- `GET /api/v1/thumbnails/job/{job_id}` returns deterministic status + variants (when complete).

### 0.4 Quality gates (cross-cutting)
Tasks:
1. **Text policy**:
   - Track C renders headline/sub_text in code only (no AI-generated text in pixels).
2. **Contrast policy**:
   - enforce contrast ratio >= `4.5:1` during render time
   - fallback to backing rect and/or text color switch
3. **AI enhancement scoping**:
   - background extension allowed only under narrow layout need and must be background-only
   - if extension quality checks fail → fallback to solid/blur background

Acceptance criteria:
- A generation must never return a low-contrast variant without applying fallback logic.

---

## Phase 1 — Track A: Channel Ingestion & Taste Model (Weeks 1–4)

### 1.1 YouTube OAuth scope extension + connect endpoint
Tasks:
1. Implement `POST /api/v1/creator/channel/connect`
2. Extend OAuth scopes with:
   - `https://www.googleapis.com/auth/youtube.readonly`
3. Store connection metadata for the creator so Track A can later scrape.
4. Trigger a background “channel scrape” job on connect.

Acceptance criteria:
- Connect endpoint returns quickly; scrape runs asynchronously.

### 1.2 Channel scraper + thumbnail download
Tasks:
1. Fetch last 20 public thumbnails for the creator channel (YouTube Data API v3 search):
   - use `maxResults=20`, order by date, type=video
2. Extract the thumbnail URL:
   - `maxres.url` else fallback to `high.url`
3. Download immediately and store in CDN/S3:
   - `/creator/{creator_id}/reference_thumbs/{video_id}.jpg`
4. Quota and resilience:
   - one scrape per creator per week max
   - cache aggressively
   - exponential backoff on quota errors
5. Handle channels with no custom thumbnails gracefully:
   - still ingest, but down-weight in taste inference.

Acceptance criteria:
- Taste inference is offline and never depends on YouTube URLs staying valid.

### 1.3 Vision style analyser → JSON-only extraction
Tasks:
1. For each downloaded reference thumbnail (cap total analyzed thumbnails to **max 20** per creator):
   - call Claude vision with JSON-only output prompt
2. Ensure analyzer output matches required fields:
   - `archetype`
   - `face_prominence`
   - `text_size_ratio`
   - `colour_temperature`
   - `contrast_level`
   - `font_weight`
   - `emotion`
   - `dominant_colors[]` (top colors as hex)
3. Cache results permanently:
   - never re-analyse the same reference thumbnail.
4. Batch where possible:
   - reduce total vision calls by grouping requests (when API supports it).

Acceptance criteria:
- Analyzer never produces non-JSON or invalid schema (runtime validation required).

### 1.4 Aggregate into `CreatorTasteModel` with recency bias
Tasks:
1. Weighted vote aggregation:
   - recent thumbnails weight `1.5x` older ones
2. Persist into `creator_taste_models`:
   - `archetype`
   - `archetype_confidence`
   - numeric parameters as weighted means
   - `dominant_palette` (top 5 hex values)
   - `sample_count`, `last_updated`
   - `source` tagged as:
     - `channel_scrape | user_selection | explicit_pref`

Acceptance criteria:
- Taste model is always available after successful ingestion (even medium/low confidence).

### 1.5 Implement learning-loop backend logic (even before UI exists)
Tasks:
1. Create service `applySelectionToTasteModel(...)` that:
   - logs selection mapping between variant and brief fields
   - updates taste model via EMA with `alpha=0.3`
2. Implement selection signal rules exactly:
   - lock archetype if same archetype selected 3 times in a row
   - if user abandons the selection screen:
     - log abandonment rate per archetype
     - do not penalize specific variants
3. Explicit overrides are never overwritten:
   - if `source=explicit_pref`, learning loop must not touch those dimensions.

Acceptance criteria:
- Learning-loop update is deterministic given stored inputs.

---

## Phase 2 — Track B: Video Pipeline & Strategy Generator (Weeks 1–4)

### 2.1 Trigger Track B after upload + transcript readiness
Tasks:
1. On the video pipeline, start Track B once:
   - transcript exists (AssemblyAI is complete)
2. If you already have a pipeline stage ordering:
   - insert Track B after transcript readiness and analysis outputs exist.

Acceptance criteria:
- Track B can run asynchronously and retryable.

### 2.2 Candidate frame extraction — two-pass + merge/dedupe (strict)
Tasks:
1. **Pass 1: structural** (FFmpeg scene detection)
   - FFmpeg scene filter threshold around `0.4`
   - extract 1 frame per scene boundary
2. **Pass 2: audio peaks**
   - derive high-energy markers from AssemblyAI transcript:
     - words like “look”, “wait”, “actually”, exclamations, laughter cues, etc.
   - extract 1 frame per peak
3. Merge + dedupe:
   - drop frames within ~2 seconds of each other
   - keep the higher-scored one (or if not scored yet, keep the higher-quality candidate based on pre-score)
4. Cap total candidate frames to **120**
5. Store candidate frames into `video_frames`:
   - `timestamp_ms`, `storage_path`, `source`, and later scoring fields

Acceptance criteria:
- Candidate pool is diverse and follows the doc’s two-pass design.

### 2.3 Frame scoring — 5 dimensions + disqualifications (store all evidence)
Tasks:
Implement the 5D scoring function and store:
1. Face quality (weight **0.30**)
   - `face_area_ratio * expression_score`
   - detect blurred/occluded faces and penalize
2. Sharpness (weight **0.20**)
   - Laplacian variance
   - normalize and disqualify frames below the **20th percentile cutoff**
3. Lighting quality (weight **0.20**)
   - histogram analysis
   - penalize clipped highlights and deep shadows
4. Composition score (weight **0.15**)
   - rule-of-thirds face placement reward
   - penalize dead-centre symmetry
5. Audio energy (weight **0.15**)
   - transcript marker proximity bonus:
     - frames within ±3 seconds of high-energy markers get +0.3 bonus

Acceptance criteria:
- You can always fetch the top 5 frames with scores and metadata for strategy generation.

### 2.4 Uploaded photo handling (Track B)
Tasks:
1. Accept up to 10 uploaded photos per video (JPEG/PNG/WEBP)
2. Store to CDN under:
   - `/creator/{creator_id}/video/{video_id}/photos/`
3. Run face detection + sharpness checks:
   - if they fail thresholds, flag but do not reject
4. Inject into asset pool with base score `0.85`
5. Persist into `video_photos`:
   - `score`, `face_detected`, `quality_warning`, etc.

Acceptance criteria:
- Photo presence changes strategy generation inputs.

### 2.5 Strategy generator — single Claude call → `ThumbnailBrief` JSON
Tasks:
1. Gather inputs exactly:
   - top 5 scored frames (scores, timestamps, face/expression metadata)
   - best video title candidate + topic tags + chapter titles
   - key moments
   - creator taste model JSON
   - whether uploaded photos exist
2. Run one Claude call (structured prompt):
   - output **ThumbnailBrief JSON only**
3. Enforce headline constraints:
   - punchy
   - under 7 words
   - matches creator’s typical text style (from taste model)
4. Return and persist:
   - `headline_text`, `sub_text?`, `emotion_target`
   - `archetype`, `face_prominence`, `text_size_ratio`
   - `colour_temperature`, `contrast_level`, `font_weight`
   - `primary_frame_id`, `secondary_frame_id?`
   - `variants[]` (4 requested types)

Acceptance criteria:
- Brief always validates and generates exactly 4 variant entries.

### 2.6 Variant selection logic based on archetype confidence
Tasks:
Implement doc-defined variant mix:
1. High confidence (>0.8)
   - 2 on-brand variants: `safe` + `safe-bold` equivalent mapping
   - 1 contrast variant
   - 1 experimental variant
2. Medium confidence (0.5–0.8)
   - 1 on-brand + 2 contrast + 1 experimental
3. Low confidence (<0.5)
   - 1 each: `safe`, `bold`, `curiosity_gap`, `minimal`

Acceptance criteria:
- Regardless of confidence, persist **exactly 4** variants of the doc’s allowed type set:
  - `safe`, `bold`, `curiosity_gap`, `minimal`

---

## Phase 3 — Track C: Deterministic Composer & Text Renderer (Weeks 1–4; integrate Weeks 5–6)

### 3.1 Deterministic layout engine + layer manifest
Tasks:
1. Implement layout engine:
   - reads `ThumbnailBrief`
   - selects archetype template from launch set (6 archetypes)
2. Implement layer manifest output and renderer:
   - `image` layers with crop + positions
   - `colour_grade` layer with LUT id + intensity
   - `text` layer with code-rendered headline/sub_text
   - `overlay` layer presets
   - `background` treatment:
     - `solid` or `blur` or `ai_extend` (background extension)
3. Template specs must use normalized percentage-based coordinates.

Launch templates:
- `face_forward`
- `text_dominant`
- `split_panel`
- `cinematic_wide`
- `product_focus`
- `curiosity_gap`

Acceptance criteria:
- Deterministic: same `ThumbnailBrief` gives same composite.

### 3.2 Text renderer in code only (never AI-generated text)
Tasks:
1. Font library at launch:
   - Inter, Bebas Neue, Montserrat, Oswald
2. Sizing rules:
   - headline at 8–14% canvas height
   - sub-text at 4–6% canvas height
3. Fit rules:
   - reduce in 2px steps if headline exceeds allowed width/lines
   - never auto-wrap mid-word
4. Contrast gate:
   - compute text/background contrast
   - if < 4.5:1:
     - auto-add semi-transparent backing rect
     - or adjust to white/black text fallback

Acceptance criteria:
- No exported variant violates the contrast policy.

### 3.3 LUT colour grading
Tasks:
1. Implement LUT apply in the compositor
2. LUT selection:
   - map `colour_temperature` to LUT set (warm/cool/neutral)
3. Deterministic grading:
   - no stochastic variations

Acceptance criteria:
- Output grading is stable across runs.

### 3.4 AI enhancement layer: background extension (optional, gated)
Tasks:
1. Enable background extension only when needed:
   - layout requires extra background area
2. Prompt scope must be background-only:
   - “Extend background, match existing lighting and colour, no new subjects.”
3. Quality gates:
   - QA review of 50 examples before enabling in production
   - if extension quality check fails → fallback to solid/blur background
4. Ensure it never extends/changes subjects:
   - enforce tight cropping/region-of-interest where possible

Acceptance criteria:
- Background extension can never add new subjects in production.

### 3.5 Variant generation in Track C
Tasks:
For each `ThumbnailBrief`, render **4 variants** by modifying:
- text contrast + text size ratio
- background treatment style
- subject/face emphasis and crop strategy

Acceptance criteria:
- Exactly 4 variants are rendered.

### 3.6 Multi-format export
Tasks:
1. Base render:
   - 1280×720 PNG for final pipeline (and/or intermediate)
2. Free crops:
   - 1080×1080 square
   - 1200×628

Acceptance criteria:
- All 3 formats exist for each variant.

---

## Phase 4 — Integration (Weeks 5–6): API contracts + Track convergence + cutover

**Full execution plan (decisions, milestones, §7.4 hybrid URLs, scope, checklist):** [`docs/thumbnails/phase4_integration_execution_plan.md`](phase4_integration_execution_plan.md)

Phase 4 is where the three tracks **converge** (`thumbnail_feature_plan.docx` §2.2, §11 Wk 5–6): §7 APIs live, staging end-to-end passes, then **cutover** from the legacy thumbnail path.

### Phase 4 — Locked decisions (summary)

Aligned to the architecture doc and Phase 3 outputs:

1. **Identifiers:** Use **`video_id`** in API contracts and paths as in §7; map from internal IDs in one documented place.
2. **Job `variants` + downloads:** **`preview_url`** for grid; **`download_url`** in **`GET .../job/{job_id}`** = signed URL for **YouTube 1280×720** (§7.4 “full res”). **Instagram** and **LinkedIn** formats via **`GET .../{variant_id}/download?format=instagram|linkedin`** (optional `format=youtube` for one code path). Avoids three expiring URLs on every poll while keeping Phase 3 multi-format exports.
3. **Selection UI:** Phase 4 ships **minimal** grid + select + async taste update + downloads; **full** doc UI (2×2 labels, regenerate cap, etc.) is **Phase 5** (§5 below).
4. **Cold-start onboarding:** **Not in Phase 4** (defer to Phase 6.1); connect/scrape/taste still run when applicable.
5. **`POST .../channel/rescrape`:** Enforce **weekly cap**, **cache**, and **backoff** on quota errors (doc risks).

### 4.1 Implement thumbnail API contract (exact endpoints)
Tasks:
Generation endpoints:
1. `POST /api/v1/thumbnails/generate`
   - body includes **`video_id`**; enforce **ownership**; returns **`job_id`**
2. `GET /api/v1/thumbnails/job/{job_id}`
   - returns **§7.4** shape:
     - `status` in doc’s set (`queued` → `extracting_frames` → `scoring` → `generating_brief` → `composing` → `complete` | `failed`)
     - `progress`, `estimated_seconds_remaining`
     - `variants` when `complete` (each variant: `variant_id`, `type`, `preview_url`, **`download_url` = YouTube full-res**, `headline_text`, `archetype`, `brief_id`)
     - `error` on failure
3. `GET /api/v1/thumbnails/video/{video_id}`
   - list variants (ownership); `video_id` is the project id in this app
4. `POST /api/v1/thumbnails/{variant_id}/select`
   - triggers **async** taste update (EMA, lock rules, etc.)
5. `POST /api/v1/thumbnails/{variant_id}/text`
   - update headline/sub_text on the variant **without full brief regen** (Track C re-render)
6. `GET /api/v1/thumbnails/{variant_id}/download?format=youtube|instagram|linkedin`
   - signed URLs for all **three** Phase 3 formats

Taste model endpoints:
1. `GET /api/v1/creator/taste-model`
2. `PATCH /api/v1/creator/taste-model` (explicit preferences override; `explicit_pref` not overwritten by learning)
3. `POST /api/v1/creator/taste-model/reset`
4. `GET /api/v1/creator/taste-model/history` (debug; internal-first OK)

Channel ingestion endpoints:
1. `POST /api/v1/creator/channel/connect`
2. `GET /api/v1/creator/channel/scrape-status`
3. `POST /api/v1/creator/channel/rescrape` (**quota-safe** — see Phase 4 decisions above)

Acceptance criteria:
- Endpoints and response shapes match **`thumbnail_feature_plan.docx` §7–§7.4** and the **hybrid download** rule in [`phase4_integration_execution_plan.md`](phase4_integration_execution_plan.md).

### 4.2 Wire Track A/B/C end-to-end
Tasks:
Implement doc end-to-end steps:
1. Signup/connect:
   - channel scrape runs background
   - taste model populated within ~2 minutes (when scrape succeeds)
2. Upload:
   - frames extraction + scoring start after upload completes
   - photos optionally injected
3. Brief generation:
   - strategy generator fires once transcript ready
4. Composition:
   - deterministic layout + text rendering + optional background extension
   - generate 4 variants
5. **Minimal** selection UI (Phase 4):
   - show variants in a grid
   - selection logged + taste update **asynchronous**
   - downloads for **all formats** (job `download_url` + download route for IG/LI)

Cross-cutting verification on this path: YouTube cache/cap/backoff, worker-based heavy work, vision cache, contrast + background-extension rules (see [`phase4_integration_execution_plan.md`](phase4_integration_execution_plan.md) §8).

Acceptance criteria:
- Full loop works in **staging** with real videos and real taste model data (**integration gate** in doc §11).

### 4.3 Cutover from old thumbnail pipeline
Tasks:
1. Keep the old pipeline only while new architecture is validated (feature-flag or parallel run).
2. After Track C + selection + learning loop works:
   - disable old thumbnail generation
   - ensure UI consumes new endpoints/variants

Acceptance criteria:
- No product flows rely on old `JobOutput.payload` thumbnails anymore.

---

## Phase 5 — Selection UI + Learning Loop + Regenerate/Edit (Weeks 7–8)

**Full execution plan (tasks, milestones, architecture invariants, checklist):** [`docs/thumbnails/phase5_selection_ui_execution_plan.md`](phase5_selection_ui_execution_plan.md)

### 5.1 Implement selection UI exactly as doc
Tasks:
1. Display 4 variants in a 2×2 grid:
   - labels: Safe, Bold, Curiosity, Minimal
2. Show headline text under each variant preview
3. Selection:
   - single click select
   - no confirmation modal (reversible from content kit view)
4. Regenerate:
   - button triggers new brief/variant generation with different random seed
   - max 3 regenerates per video
5. Edit text:
   - inline headline edit updates text layer only
   - re-render Track C without full AI regen
6. Downloads:
   - format tabs:
     - YouTube (1280×720)
     - Instagram (1080×1080)
     - LinkedIn (1200×628)

Acceptance criteria:
- The UI produces selection events consistent with the backend update logic.

### 5.2 Selection → taste model update behavior
Tasks:
1. On variant select:
   - log which `ThumbnailBrief` fields the selected variant corresponded to
2. Update:
   - EMA update (`alpha=0.3`)
3. Archetype lock:
   - if selected same archetype 3 times in a row:
     - lock archetype with high confidence
     - stop exploring alternatives
4. Abandonment signal:
   - if user abandons selection:
     - soft-negative log abandonment rate per archetype
     - do not penalize specific variants
5. Explicit override enforcement:
   - explicit overrides never overwritten

Acceptance criteria:
- Taste model shifts match doc rules and are auditable.

### 5.3 Job status UX
Tasks:
1. Provide job progress states:
   - queued | extracting_frames | scoring | generating_brief | composing | complete | failed
2. Delivery:
   - polling or SSE (doc allows either); implement whichever is consistent with your current system style

Acceptance criteria:
- No infinite loading; users see progress and actionable failures.

---

## Phase 6 — Later phases (Weeks 9–10): cold start picker + explicit prefs + rescrape + oscillation + debug history

**Detailed build plan (inventory vs code, Phase 7 release wave, testing matrix):** [`phase6_phase7_complete_build_plan.md`](phase6_phase7_complete_build_plan.md)

### 6.1 Cold start onboarding selector (3-scenario handling)
Tasks:
1. If creator has no taste model:
   - scenario A: channel has 10+ videos
     - taste model populated within ~2 minutes; analyze all 20 thumbnails
     - expect medium-high confidence
   - scenario B: channel has <10 videos OR scrape fails
     - show onboarding archetype selector:
       - 5 example thumbnails representing archetypes
       - ask user single tap (~10 seconds)
       - fallback default archetype: `text_dominant`
   - scenario C: brand new creator (zero videos)
     - show archetype selector
     - provide “skip for now” option using default `text_dominant`

Acceptance criteria:
- New users always reach usable outputs without waiting for full channel analysis.

### 6.2 Explicit preference panel (override semantics)
Tasks:
1. Implement explicit preference UI and endpoint:
   - `PATCH /api/v1/creator/taste-model`
2. Controls:
   - preferred archetype
   - face prominence slider
   - text heaviness slider
   - colour temperature radio
3. Semantics:
   - explicit preference immediately overwrites inferred dimensions
   - tag `source: explicit_pref`
   - learning loop must not override these dims

Acceptance criteria:
- Manual preferences persist and are provably not overwritten by EMA learning.

### 6.3 Taste model reset
Tasks:
1. Implement `POST /api/v1/creator/taste-model/reset`
2. Clears selection-based learning and returns to channel scrape defaults.

Acceptance criteria:
- Reset restores baseline behavior immediately.

### 6.4 Channel rescrape trigger + quota safety
Tasks:
1. Implement `POST /api/v1/creator/channel/rescrape`
2. Apply constraints:
   - one scrape per creator per week max
   - exponential backoff
   - aggressive caching

Acceptance criteria:
- Rescrape doesn’t cause quota incidents.

### 6.5 Taste divergence mitigation (oscillation detection)
Tasks:
1. Track selection history and compute whether choices are oscillating:
   - “no consistent pattern after 10 videos”
2. If oscillation detected:
   - stop updating learned params
   - fall back to channel-scrape archetype
   - log oscillation for review

Acceptance criteria:
- Taste models stabilize for inconsistent creators.

### 6.6 Taste model history / debug view
Tasks:
1. Store a history log for every taste update:
   - before/after params
   - selection mapping that caused update
2. Provide an internal debug view/tool page (internal tool first).

Acceptance criteria:
- You can answer “why did the generator change?” with evidence.

---

## Cross-cutting risk mitigations (must be built as tasks)

### YouTube API quota (Med / High impact)
Implement:
- cache scrape results aggressively
- one scrape per creator per week max
- exponential backoff on quota errors
- pre-fetch at signup during off-peak hours

### Frame extraction speed (Med / High impact)
Implement:
- run FFmpeg extraction on a worker queue, not web server
- target <45s for 20-min video
- pre-warm workers during video upload processing

### Vision analyser cost (Med / Med impact)
Implement:
- analyze max 20 thumbnails per creator
- batch vision calls when possible
- cache permanently; never re-analyse the same thumbnail twice

### Text rendering contrast failures (Low / Med impact)
Implement:
- auto-check contrast at render time
- fallback to white text with dark backing rect
- never ship contrast <4.5:1

### Background extension hallucinations (Med / Med impact)
Implement:
- only background extension, never for subjects
- review 50 examples before enabling in production
- fallback to solid-colour background if extension quality check fails

### Taste divergence (Low / Low impact)
Implement:
- oscillation detection after ~10 videos
- stop learning and fall back to channel scrape archetype
- log oscillation

---

## Release gates (Definition of Done)

1. `ThumbnailBrief` and `CreatorTasteModel` validated at runtime.
2. Exactly 4 variants generated per brief with types:
   - `safe`, `bold`, `curiosity_gap`, `minimal`
3. Track C deterministic compositor + code-rendered text + contrast gates pass.
4. Background extension:
   - gated, background-only, quality gate + fallback.
5. Track A/B/C integration end-to-end:
   - generate → select → learn → update taste model.
6. Cold-start onboarding selector works for 10+ / <10 / 0 videos.
7. Explicit preferences override semantics are correct and auditable.
8. Oscillation detection stops learning after ~10 videos and logs divergence.
9. Taste history/debug view exists for QA.

