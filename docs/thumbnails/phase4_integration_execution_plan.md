# Phase 4 — Integration Execution Plan (API + Track Convergence + Cutover)

This document is the **Phase 4 implementation blueprint**. It extends the summary in `docs/thumbnails/build_plan_full.md` and stays aligned to:

- `thumbnail_feature_plan.docx` — especially **§7 API Contracts**, **§7.4 Job Status Schema**, **§11 Sprint (Weeks 5–6 integration gate)**, and the **three-track architecture** (§2.2).
- Phases **0–3** already delivered: contracts, Track A/B/C pipelines, deterministic composer, multi-format export.

**Phase 4 window:** Weeks 5–6 (integration + cutover), per the doc’s convergence milestone.

---

## 1) Phase 4 Goal

**Ship a single staging-ready path:** persisted taste model, **all §7 endpoints live**, Tracks A/B/C **wired end-to-end**, **multi-format** delivery proven, **legacy thumbnail pipeline** removable once validated.

**Exit gate (doc §11):** First **four real variants** from a **real video** using a **real taste model**, with downloads available in **all three formats** (via the agreed URL strategy below).

---

## 2) Locked Product / API Decisions

These decisions prevent drift between the Word spec, Phase 3 multi-format work, and the app.

| Topic | Decision |
|--------|----------|
| **Identifiers (`video_id`)** | Follow the architecture doc: **`video_id`** in API paths and request bodies where the spec says so. Map from internal models (e.g. project ↔ video) in one place; document the mapping in API notes so there is a single mental model. |
| **§7.4 `download_url` vs Phase 3 multi-format** | **Hybrid:** `GET /api/v1/thumbnails/job/{job_id}` returns variants with **`preview_url`** (grid) and **`download_url`** as the **signed URL for the YouTube export (1280×720)** — this matches §7.4’s “full res” default. **Instagram (1080×1080)** and **LinkedIn (1200×628)** are served via **`GET /api/v1/thumbnails/{variant_id}/download?format=instagram|linkedin`** (and optionally `format=youtube` for a single code path). Rationale: avoids stuffing three expiring signed URLs into every poll response; keeps Phase 3’s three exports authoritative without contradicting §7.4. |
| **Selection UI scope** | Phase 4 ships a **minimal** selection surface: show variants, allow **select**, **async taste update**, **downloads** for all formats. The **full** doc selection UX (2×2 labels, regenerate cap, copy polish) is **Phase 5** (`build_plan_full.md` §5). |
| **Cold-start onboarding** | **Explicitly out of scope** for Phase 4. Do not build the three-scenario archetype picker (Phase 6.1 in the build plan). **Connect → scrape → taste model** still runs when the channel is scrapable; no extra onboarding UI in this phase. |
| **Channel rescrape + quota** | **`POST /api/v1/creator/channel/rescrape`** must respect **weekly cap**, **aggressive caching**, and **exponential backoff** on quota errors (doc risks + Track A). |

---

## 3) Out of Scope (Phase 4)

- Full **cold-start onboarding** UI (10+ / <10 / zero videos flows).
- **Phase 5** polish: labeled 2×2 grid, regenerate limit UX, inline edit UX beyond what the **text** endpoint requires.
- **Phase 6** items: oscillation UX, full explicit-prefs panel beyond **PATCH** needed for integration, taste debug UI for creators (history endpoint may still be **internal-first**).

---

## 4) Architecture Invariants (Do Not Drift)

1. **ThumbnailBrief** remains the **breaking-change boundary** between tracks; runtime validation at handoffs.
2. **Exactly four variants** per brief: `safe`, `bold`, `curiosity_gap`, `minimal`.
3. **Track A** → taste; **Track B** → brief + assets; **Track C** → deterministic render, **text in code**, contrast + LUT rules, optional **background-only** AI extension (gated).
4. **Learning loop** (backend): on select → log mapping → **EMA `alpha=0.3`**; **archetype lock** after three consecutive same archetype selections; **abandonment** as soft signal per archetype (no per-variant penalty); **explicit_pref** dimensions never overwritten by learning.
5. **Auth:** existing middleware; **Bearer + video ownership** on generate/list/select/download as in §7.
6. **Response envelope:** follow existing API conventions (doc §7 intro).

---

## 5) Milestone P4-A — API Contract (§7.1–7.3, §7.4)

### 5.1 Thumbnail generation and assets (§7.1)

| Endpoint | Required behavior |
|----------|-------------------|
| `POST /api/v1/thumbnails/generate` | Accept **`video_id`** (doc). Verify creator **owns** the video. Enqueue async generation; return **`job_id`** immediately. |
| `GET /api/v1/thumbnails/job/{job_id}` | Return **§7.4 schema** (see §5.4 below). |
| `GET /api/v1/thumbnails/video/{video_id}` | List generated variants for the video (project id); **ownership** check. *Uses a `video/` segment so routes do not collide with `.../{variant_id}/download`.* |
| `POST /api/v1/thumbnails/{variant_id}/select` | Mark variant selected; trigger **asynchronous** taste update (EMA + lock rules). |
| `POST /api/v1/thumbnails/{variant_id}/text` | Update `headline` / `sub_text`; **re-render Track C only** (no new strategy/brief call). |
| `GET /api/v1/thumbnails/{variant_id}/download?format=youtube\|instagram\|linkedin` | Return **signed URL** for requested format (1280×720, 1080×1080, 1200×628 per Phase 3). |

**Acceptance:** OpenAPI or integration tests cover happy path + 401/403/404 for ownership and missing resources.

### 5.2 Taste model (§7.2)

| Endpoint | Required behavior |
|----------|-------------------|
| `GET /api/v1/creator/taste-model` | Current `CreatorTasteModel` for authenticated creator. |
| `PATCH /api/v1/creator/taste-model` | Partial update; **explicit preferences** tagged **`source: explicit_pref`**; learning must **not** overwrite those dimensions. |
| `POST /api/v1/creator/taste-model/reset` | Reset to **channel-scrape baseline**; clear selection-derived learning per doc. |
| `GET /api/v1/creator/taste-model/history` | Selection-linked updates / brief parameters for **debugging** (internal-first is acceptable). |

### 5.3 Channel ingestion (§7.3 + quota)

| Endpoint | Required behavior |
|----------|-------------------|
| `POST /api/v1/creator/channel/connect` | Triggers **background** channel scrape (non-blocking response). |
| `GET /api/v1/creator/channel/scrape-status` | Progress / state / estimated completion where applicable. |
| `POST /api/v1/creator/channel/rescrape` | Manual rescrape with **rate limits**: e.g. **one rescrape per creator per week**, reuse cache where possible, **backoff** on YouTube quota errors; clear **429/403**-style messaging when blocked. |

### 5.4 Job status schema (§7.4) + variant payload (hybrid)

**`GET /api/v1/thumbnails/job/{job_id}`** response must include:

- `job_id: string`
- `status: 'queued' | 'extracting_frames' | 'scoring' | 'generating_brief' | 'composing' | 'complete' | 'failed'`
- `progress: number` (0–100)
- `estimated_seconds_remaining: number`
- `variants: ThumbnailVariant[] | null` — **populated only when** `status === 'complete'`
- `error: string | null`

**`ThumbnailVariant` (job payload, aligned to doc + hybrid decision):**

- `variant_id: string`
- `type: 'safe' | 'bold' | 'curiosity_gap' | 'minimal'`
- `preview_url: string` — CDN URL for grid preview (e.g. ~640px wide per doc)
- `download_url: string` — **signed URL for YouTube 1280×720** (primary “full res” in §7.4)
- `headline_text: string`
- `archetype: Archetype` (launch enum)
- `brief_id: string`

**Instagram / LinkedIn:** clients obtain via **`GET .../download?format=...`** (see §2).

### 5.5 Errors and validation

- Invalid **ThumbnailBrief** or invalid variant set → job **`failed`** with **`error`** set (no silent corruption).
- All failures at track boundaries should be **explicit** in logs and, where appropriate, in API error bodies.

**Milestone P4-A exit:** Every §7 route implemented; job polling matches §7.4; hybrid download strategy documented for frontend clients.

---

## 6) Milestone P4-B — End-to-End Wiring (Staging)

Implement and verify the doc’s integrated flow (see `build_plan_full.md` §4.2):

1. **Connect** → OAuth / connect endpoint → **background scrape** → thumbnails in storage → **vision + aggregation** → **`creator_taste_models`** row.
2. **Upload / video ready** → Track B: **frame extraction + scoring** (+ optional **photos** in pool).
3. **Transcript (and analysis) ready** → **strategy generator** → validated **ThumbnailBrief** + **four variants** rows.
4. **Track C** → **four composed variants** + **preview** + **YouTube** asset + stored derivatives for IG/LI **or** on-demand generation behind download route (must meet Phase 3 acceptance: all three formats exist per variant).
5. **Minimal UI:** list by `video_id`, poll job, **grid**, **select** (async learning), **download** three formats.

**Staging acceptance:**

- Full loop works with **real video** and **real taste model** inputs (not mocked briefs).
- **No** dependency on cold-start UI; taste may come from scrape only for this gate.

---

## 7) Milestone P4-C — Cutover from Legacy Pipeline

1. Run new pipeline **behind a feature flag** or in parallel until the staging gate passes.
2. **Disable** legacy thumbnail generation once P4-B is green.
3. Ensure **all product surfaces** that show thumbnails consume **new endpoints** and **DB-backed variants** — not legacy **`JobOutput.payload`** thumbnail blobs.
4. Add or verify **monitoring**: job failure rate, scrape/quota errors, compose/render errors.

**Exit:** No critical user flow relies on the old thumbnail pipeline.

---

## 8) Milestone P4-D — Cross-Cutting Risk Verification

On the **integrated** path, confirm mitigations from the doc (see `build_plan_full.md` “Cross-cutting risk mitigations”):

| Risk | Verification |
|------|----------------|
| YouTube quota | Caching, weekly scrape cap, backoff on errors. |
| Frame extraction load | Heavy work on **worker queue**, not web tier. |
| Vision cost | Cap reference thumbnails analyzed; **permanent cache** for same asset. |
| Contrast | Track C enforces **≥ 4.5:1** with deterministic fallback. |
| Background extension | **Background-only**; gated; fallback if quality check fails. |

---

## 9) Deliverables Checklist

- [x] All **§7** endpoints implemented with **`video_id`** and **ownership** rules.
- [x] **§7.4** job response shape + **hybrid** variant fields (`preview_url`, `download_url` = YouTube; other formats via **download** query). `estimated_seconds_remaining` is **`number | null`** (nullable when unknown).
- [x] **Rescrape** + **quota** behavior enforced and testable (API weekly gate + worker quota).
- [ ] **Staging** demo: connect → upload → job → **4 variants** → **3 formats** → select → observable taste update — **verify manually** (`docs/TESTING_full_stack_checklist.md`).
- [x] **Cutover** tooling: `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE` + `GET /api/v1/public/config` + job **POST** rejection + UI hides legacy thumbnails when flag is on.
- [x] **Cold-start onboarding** not part of this phase (explicitly deferred).

### Gap coverage (post-audit)

| Gap | Resolution |
|-----|------------|
| Legacy kit still surfacing processJob thumbnails | Server rejects `outputTypes` containing `thumbnails` when flag is on; **JobConfigForm** / **StatusClient** read **`/api/v1/public/config`** and hide legacy UX; see `lib/thumbnail/feature-flags.ts`. |
| Monitoring | **`[thumbnail-obs]`** JSON logs via `lib/observability/thumbnail-events.ts` (worker + select + reset). |
| OpenAPI / contract docs | **`docs/api/openapi-v1-thumbnails.yaml`** + **`docs/api/authentication.md`**. |
| `video_id` vs `projectId` for photos | **`POST .../photos/upload-url`** accepts **`video_id`** or **`projectId`**. |
| `GET /thumbnails/video/{id}` = latest job only | Documented here and in OpenAPI description. |
| Bearer vs session | Documented in **`docs/api/authentication.md`**. |
| Per-dimension explicit prefs | **Deferred**: whole-row `source: explicit_pref` blocks learning; fine-grained overrides are a later iteration. |
| Selection “async” | **Select** awaits learning for a consistent `tasteModel` response; observability logs still mark `variant_selected`. |
| `POST /connect` vs scrape timing | Scrape runs after **OAuth callback** when tokens are valid (non-blocking to the initial POST). |

---

## 10) Suggested Sequencing

| Week | Focus |
|------|--------|
| **Week 1** | P4-A: thumbnail + job + list + download routes; taste GET/PATCH/reset/history; channel status + rescrape with limits; align worker completion payload to §7.4. |
| **Week 2** | P4-B minimal UI + end-to-end test pass; P4-D spot checks; P4-C cutover behind flag then default-on in staging. |

Adjust to team capacity; **API completeness (P4-A)** should precede **full staging gate (P4-B)**.

---

## 11) Relationship to Other Phases

- **Phase 5** (`build_plan_full.md` §5): Full selection UI, regenerate cap, labeled grid, job UX polish — builds on Phase 4 APIs. **Deep dive:** [`phase5_selection_ui_execution_plan.md`](phase5_selection_ui_execution_plan.md).
- **Phase 6** (`build_plan_full.md` §6): Cold-start picker, explicit prefs UI, oscillation, rescrape polish, debug history for creators — **cold-start explicitly not in Phase 4**.

---

## 12) References

- `docs/thumbnails/build_plan_full.md` — Phase 4 summary and global roadmap.
- `thumbnail_feature_plan.docx` — §7 API Contracts, §7.4 Job Status, §11 Sprint plan.
- Phase 3: `docs/thumbnails/phase3_trackC_execution_plan.md` — multi-format dimensions and Track C rules.
