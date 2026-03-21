# Phase 3 (Track C) — Deterministic Composer Execution Plan

This plan is a Phase 3 implementation blueprint aligned to the architecture decisions in `thumbnail_feature_plan.docx` and consistent with `docs/thumbnails/build_plan_full.md`.

It focuses on Track C (deterministic composition), plus the required integration boundaries so Track C outputs are production-usable without drifting from the original spec.

---

## 1) Phase 3 Goal and Non-Negotiables

### Goal
Implement a deterministic thumbnail compositor that consumes `ThumbnailBrief` and outputs exactly 4 variants with code-rendered text, contrast-safe rendering, and multi-format exports.

### Non-negotiables (doc-aligned)
1. Deterministic rendering: same brief + same assets + same versions -> same output intent.
2. Text rendered in code only (no AI-generated text pixels).
3. Contrast policy enforced (`>= 4.5:1`) with deterministic fallback chain.
4. Exactly 4 persisted variant types:
   - `safe`, `bold`, `curiosity_gap`, `minimal`
5. Background extension is optional, gated, and background-only.
6. Launch template archetypes (6):
   - `face_forward`, `text_dominant`, `split_panel`, `cinematic_wide`, `product_focus`, `curiosity_gap`
7. Launch font family stack includes:
   - `Inter`, `Bebas Neue`, `Montserrat`, `Oswald` (fallbacks allowed after these).

---

## 2) Inputs and Contracts

## 2.1 Canonical Input Contract: `ThumbnailBrief`

Track C consumes a validated brief only. Required semantic fields:

1. Identity:
   - `brief_id`, `video_id`, `creator_id`, `created_at` (or deterministic DB/API mapping equivalents).
2. Content:
   - `headline_text`, `sub_text?`, `emotion_target`, `topic_tags`.
3. Style:
   - `archetype`, `face_prominence`, `text_size_ratio`, `colour_temperature`, `contrast_level`, `font_family`, `font_weight`.
4. Asset references:
   - `primary_frame_id`, `secondary_frame_id?`, `use_uploaded_photo`, `photo_id?`.
5. Variants:
   - `variants[]` with exactly one each of allowed type set.

Validation boundary:
1. Reject invalid enum values.
2. Reject invalid variant set cardinality.
3. Fail composition stage loudly with explicit error payload.

## 2.2 Internal Render Manifest (new Track C boundary)

Create a manifest contract generated from brief + evidence assets:

1. `canvas`: width/height, format.
2. `template`: archetype template id + version.
3. `layers[]`:
   - `image`: source id, crop box, transform.
   - `text`: text content, font family, weight, size, line policy, anchor box.
   - `overlay`: treatment preset.
   - `colour_grade`: LUT id + intensity.
   - `background`: `solid|blur|ai_extend` and rationale metadata.
4. `quality`:
   - measured contrast ratio
   - fallback path used
5. `versions`:
   - renderer version
   - template pack version
   - LUT pack version
6. `manifest_hash`:
   - deterministic hash for replay/audit.

Acceptance:
1. Manifest generation is deterministic.
2. Manifest can reconstruct render decisions post-hoc.

---

## 3) Implementation Areas and Workstreams

## 3.1 Template Registry and Layout Engine

### Tasks
1. Create template registry for 6 launch archetypes.
2. Define template geometry in normalized percentages (not absolute pixels).
3. Implement deterministic layout solver:
   - choose subject crop and text placement using brief params and variant role.
   - deterministic tie-breakers for equivalent candidates.
4. Ensure all template calculations are pure and replayable.

### Output
1. `LayerManifest` with chosen template and layer placements.

### Acceptance
1. Same input yields same template selection and placements.
2. No randomized fallback in layout selection.

## 3.2 Text Renderer (Code-only)

### Tasks
1. Use code-rendered text only.
2. Launch font stack:
   - `Inter`, `Bebas Neue`, `Montserrat`, `Oswald`.
3. Implement text sizing rules:
   - headline target: 8-14% canvas height.
   - subtext target: 4-6%.
4. Fit policy:
   - decrease in 2px steps until fit.
   - never split words mid-word.
5. Add text overflow fallback policy and explicit hard-fail state.

### Acceptance
1. No AI-generated text compositing.
2. All rendered headlines obey fit constraints and policy.

## 3.3 Contrast Gate and Fallback Chain

### Tasks
1. Measure effective luminance where text is rendered.
2. Enforce contrast ratio `>= 4.5:1`.
3. Deterministic fallback chain:
   - text color swap
   - semi-transparent backing rect
   - stronger backing
   - hard-safe fallback mode
4. Persist measured ratio and fallback reason.

### Acceptance
1. No exported variant below contrast threshold.
2. Every fallback decision is explainable in stored metadata.

## 3.4 LUT Color Grading

### Tasks
1. Implement LUT application in composer.
2. Map `colour_temperature` -> LUT family:
   - warm/cool/neutral.
3. Keep deterministic intensity values (no random noise).
4. Version LUT pack for reproducibility.

### Acceptance
1. Output grading stable across reruns.
2. LUT decisions auditable via manifest metadata.

## 3.5 Background Extension (Optional, Gated)

### Tasks
1. Enable extension only when layout requires additional background area.
2. Restrict model prompt and mask scope to background-only.
3. Add quality gate:
   - if extension fails quality checks, fallback to `solid|blur`.
4. Feature-flag extension for staged rollout.

### Acceptance
1. No new subject introduction in production path.
2. Disabled-by-default until QA set passes.

## 3.6 Variant Rendering Policy

### Tasks
1. Render exactly four variants for every brief.
2. Use deterministic per-variant deltas:
   - text size ratio
   - text/overlay treatment
   - background treatment
   - framing emphasis
3. Preserve fixed persisted type set while allowing role-based behavior.

### Acceptance
1. Exactly 4 variants produced and persisted for each brief.
2. Variant outputs are visually distinct and policy-consistent.

## 3.7 Multi-Format Export

### Tasks
1. Export each variant to:
   - 1280x720 (YouTube)
   - 1080x1080 (Instagram)
   - 1200x628 (LinkedIn)
2. Ensure per-format safe zones preserve text readability.
3. Store format outputs and signed URL retrieval path.

### Acceptance
1. All 3 formats exist for each variant.
2. Text readability remains within policy in all formats.

---

## 4) Data Model / Persistence Plan (Track C additions)

Add or extend storage to keep render decisions auditable:

1. `thumbnail_variants` additions (or equivalent metadata column):
   - template id/version
   - LUT id/intensity
   - manifest hash
   - contrast ratio measured
   - fallback path info
   - extension used boolean + quality result
2. Optional `thumbnail_variant_renders` table if multiple format artifacts are stored separately:
   - variant id
   - format (`youtube|instagram|linkedin`)
   - width/height
   - storage key
3. Optional `thumbnail_render_manifests` table:
   - manifest JSON
   - renderer version
   - createdAt

Acceptance:
1. Any output can be traced to exact inputs and render policy.
2. Debugging "why this output changed" is possible with DB evidence.

---

## 5) API and Integration Impact

Phase 3 should keep existing generation endpoints stable while enabling Track C output fidelity.

Required integration alignment:

1. `GET /api/v1/thumbnails/job/{job_id}`:
   - return variant previews from Track C outputs when complete.
2. `GET /api/v1/thumbnails/{variant_id}/download?format=...`:
   - serve 3-format assets from Track C exports.
3. `POST /api/v1/thumbnails/{variant_id}/text`:
   - rerender text layer only (no full Track B regeneration).

Track C composition should run after Track B brief creation and before job completion.

---

## 6) Execution Sequence (Recommended)

## Milestone C1 — Manifest + Template Registry
1. Define manifest schema.
2. Implement template registry for 6 archetypes.
3. Add deterministic layout solver skeleton.

Gate:
1. Deterministic manifest generation test passes.

## Milestone C2 — Text Renderer + Contrast Enforcement
1. Implement launch font stack and fitting logic.
2. Add contrast measurement and fallback chain.
3. Wire render metadata capture.

Gate:
1. Contrast policy test suite passes.

## Milestone C3 — LUT + Variant Policy
1. Add LUT mapping and deterministic grading.
2. Apply variant deltas across 4 fixed types.
3. Verify visual distinctness and consistency.

Gate:
1. Exactly 4 variants generated and persisted with metadata.

## Milestone C4 — Multi-format Export
1. Add 1080x1080 and 1200x628 derivations.
2. Save and expose format-specific assets.

Gate:
1. Download endpoint passes all formats for each variant.

## Milestone C5 — Background Extension (flagged)
1. Implement background-only extension path.
2. Add quality gate and fallback.
3. Keep feature flag off by default.

Gate:
1. QA sample pass before enabling flag.

---

## 7) Test Plan (Comprehensive)

## 7.1 Determinism Tests
1. Same brief + same source assets rerun N times -> same manifest hash.
2. Same variant type rerun -> same measured policy outputs (contrast/fallback path).

## 7.2 Template Tests
1. Each of 6 templates can render with valid brief.
2. Missing secondary frame gracefully handled in templates that can degrade.

## 7.3 Text/Contrast Tests
1. Long headline edge cases.
2. Subtext on/off.
3. Dark and bright source backgrounds.
4. Verify no output < 4.5:1.

## 7.4 Variant Policy Tests
1. Exactly 4 outputs every run.
2. `safe|bold|curiosity_gap|minimal` persisted once each.
3. Role-based deltas are applied and visible in metadata.

## 7.5 Format Tests
1. Each variant exports all 3 sizes.
2. Download URLs valid.
3. Text remains readable in crops.

## 7.6 Extension Safety Tests
1. Extension called only when layout requires.
2. Fallback path triggers correctly on low quality.
3. No new-subject cases in QA sample set.

---

## 8) Risk Controls and Rollout

1. Feature flags:
   - `THUMBNAIL_TRACKC_ENABLED` — **default ON** (deterministic composer). Set to `false` / `0` / `no` / `off` to use the legacy Sharp renderer path.
   - `THUMBNAIL_BG_EXTENSION_ENABLED`
   - `THUMBNAIL_REQUIRE_TRANSCRIPT` — when `true`, Track B thumbnail jobs **fail** if no transcript `JobOutput` exists (no empty fallback).
2. Internal-tool-first rollout:
   - first for internal projects / canary creators.
3. Metrics to track:
   - render failure rate
   - contrast fallback frequency
   - extension fallback rate
   - avg compose latency by format
4. Rollback strategy:
   - disable Track C flag and fall back to previous variant renderer path.

---

## 9) Definition of Done (Phase 3)

1. Track C deterministic composer is production integrated.
2. Text rendering is code-only with required font stack and fit rules.
3. Contrast gate (`>=4.5:1`) enforced for all outputs.
4. Exactly 4 fixed variant types rendered and persisted for each brief.
5. Multi-format export available per variant.
6. Render decisions are auditable (manifest/version/metadata).
7. Background extension is gated, background-only, with quality fallback.
8. End-to-end Track B -> Track C -> API output path passes integration tests.

---

## 10) Explicit Anti-Drift Notes

To remain aligned with `thumbnail_feature_plan.docx`:

1. Do not introduce new persisted variant types.
2. Do not bypass `ThumbnailBrief` validation boundary.
3. Do not render AI-generated text directly into images.
4. Do not enable background extension globally before QA gate.
5. Keep template and LUT versions explicit and immutable per render.

