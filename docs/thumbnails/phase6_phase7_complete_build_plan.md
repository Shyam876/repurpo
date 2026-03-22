# Phase 6 & Phase 7 — Complete build plan (detailed)

This document is the **detailed execution companion** to:

- **`docs/thumbnails/build_plan_full.md`** — Phase 6 (§6.1–6.6), cross-cutting mitigations, and Release gates (§663–676).
- **`thumbnail_feature_plan.docx`** — cold start, explicit prefs, taste loop, rescrape, oscillation (product intent).
- **`docs/thumbnails/implementation_gap_notes.md`** — **current code vs spec** (must read before estimating).

**Naming:** The official roadmap file defines **Phase 6** only. This document adds an interpretive **Phase 7** as the **release-candidate wave**: verify Release gates, harden operations, and run final QA. Adjust labels in your PM tool if you prefer “Sprint RC” instead of “Phase 7.”

**Implementation status (app):** Cold-start picker (visual tiles + skip + scrape banner), **`/dashboard/settings`** (explicit prefs + reset + rescrape), **`/internal/taste-history`** (gated debug history), and nav links are implemented in-repo. Operational QA: `docs/runbooks/phase7-release-qa.md`. Gaps vs fine-grained per-field `explicit_pref` remain in `implementation_gap_notes.md`.

---

## Table of contents

1. [Goals and scope](#1-goals-and-scope)
2. [Architecture and data flow (reminder)](#2-architecture-and-data-flow-reminder)
3. [Inventory: what is already implemented](#3-inventory-what-is-already-implemented)
4. [Phase 6 — detailed work packages](#4-phase-6--detailed-work-packages)
5. [Phase 7 — release candidate](#5-phase-7--release-candidate)
6. [Cross-cutting mitigations (mapped to code/ops)](#6-cross-cutting-mitigations-mapped-to-codeops)
7. [Final testing matrix](#7-final-testing-matrix)
8. [Milestones and sequencing](#8-milestones-and-sequencing)
9. [Explicit out of scope](#9-explicit-out-of-scope)
10. [Reference index (files and endpoints)](#10-reference-index-files-and-endpoints)

---

## 1. Goals and scope

### 1.1 Phase 6 (from `build_plan_full.md` §542–618)

| § | Theme | One-line goal |
|---|--------|----------------|
| **6.1** | Cold start onboarding | Three scenarios (10+ videos / &lt;10 or failed scrape / zero videos) so **no creator is blocked** waiting for analysis. |
| **6.2** | Explicit preference panel | UI + semantics: overrides are **persistent**, tagged **`explicit_pref`**, and **learning must not clobber** them (per spec). |
| **6.3** | Taste model reset | One action returns taste to **channel-scrape baseline**, clearing selection-driven drift. |
| **6.4** | Channel rescrape | Manual refresh of channel thumbnails with **quota safety** (weekly cap, backoff, caching). |
| **6.5** | Oscillation | After enough inconsistent selections, **stop learning** and **fall back** toward scrape baseline; **log for review**. |
| **6.6** | History / debug | **Auditable history** of taste changes; **internal** debug view first. |

### 1.2 Phase 7 (interpretive — Release gates + hardening + QA)

Satisfy **`build_plan_full.md` §663–676** (Release gates) and close operational gaps (monitoring, runbooks, optional background-extension policy for launch).

### 1.3 Non-goals (see [§9](#9-explicit-out-of-scope))

Replacing Track C with full diffusion “generate entire thumbnail in Flux”; expanding to 15 archetype templates before launch.

---

## 2. Architecture and data flow (reminder)

- **Track A** infers an initial **`CreatorTasteModel`** from channel thumbnail scrape + vision analysis (when YouTube is connected).
- **Track B** produces **`ThumbnailBrief`** content + frame references; strategy generator consumes **taste** (see `lib/thumbnail/trackb/strategy-generator.ts`).
- **Track C** renders final PNGs deterministically (`composeTrackCVariant` / worker `thumbnail-generation-job`).
- **Learning:** selection events → EMA + lock rules in `lib/thumbnail/learning/applySelectionToTasteModel.ts`; oscillation in `lib/thumbnail/learning/oscillation.ts`.

Phase 6 work mostly touches **taste lifecycle** (cold start, explicit overrides, reset, rescrape, oscillation UX, history visibility), not the compositor itself.

---

## 3. Inventory: what is already implemented

### 3.1 HTTP API (server routes)

| Endpoint | File | Purpose |
|----------|------|---------|
| `GET /api/v1/creator/taste-model` | `app/api/v1/creator/taste-model/route.ts` | Read taste; **404** if no row. |
| `PATCH /api/v1/creator/taste-model` | same | **Explicit prefs**; sets `source: explicit_pref` on create/update. Supported JSON keys include `archetype`, `archetype_confidence`, `face_prominence`, `text_size_ratio`, `colour_temperature`, `contrast_level`, `font_weight`, `font_family`. |
| `POST /api/v1/creator/taste-model/reset` | `app/api/v1/creator/taste-model/reset/route.ts` | Reset to channel baseline via `resetTasteModelToChannelBaseline`. |
| `GET /api/v1/creator/taste-model/history` | `app/api/v1/creator/taste-model/history/route.ts` | Paginated `creatorTasteModelUpdateHistory` rows (debug). |
| `POST /api/v1/creator/channel/rescrape` | `app/api/v1/creator/channel/rescrape/route.ts` | Manual rescrape; **429** with `retry_after_seconds` if within **7 days** of `lastScrapedAt`; **409** if active job; **503** if queue missing. |

### 3.2 Learning and oscillation

- **`lib/thumbnail/learning/applySelectionToTasteModel.ts`** — EMA (`alpha = 0.3`), archetype lock, skip when `existingTasteModel.source === 'explicit_pref'` (see §3.3).
- **`lib/thumbnail/learning/oscillation.ts`** — Last **10** `user_selection` events; if **≥4 distinct** brief archetypes → pause learning, snap archetype toward `parameters.scrape_baseline_archetype`, write **`creatorTasteModelUpdateHistory`** with `reason: oscillation_pause`.

### 3.3 Explicit prefs vs spec (`implementation_gap_notes.md`)

- **Spec:** Per-dimension overrides; learning must not overwrite **those** dimensions.
- **Code today:** If the taste row has **`source === 'explicit_pref'`**, **all** selection-driven learning is skipped (coarse gate). **Fine-grained per-field explicit flags** are **not** implemented; future work could use `parameters` JSON or `explicit_overrides` column.

### 3.4 Cold start UI (minimal)

- **`app/dashboard/TasteColdStartPicker.tsx`** — Renders when `GET /api/v1/creator/taste-model` returns **404**; lists **all** `THUMBNAIL_ARCHETYPES` as buttons; **`PATCH`** with chosen `archetype` creates taste with **`explicit_pref`**.
- **Gaps vs §6.1:** No **5 illustrated example thumbnails**; no dedicated **“Skip for now”** control (user can dismiss by not interacting only if flow allows — today the picker is on dashboard when 404).

### 3.5 Background extension (Track C)

- **`lib/thumbnail/background/background-extension.ts`** — **Stub**: no production image model; gated by env; falls back safely (see `implementation_gap_notes.md`).

---

## 4. Phase 6 — detailed work packages

### 4.1 P6-A — Cold start onboarding (§6.1)

**Spec excerpt (`build_plan_full.md`):**

- **Scenario A:** Channel has **10+ videos** → taste populated in ~2 minutes; **20 thumbnails** analyzed; medium–high confidence.
- **Scenario B:** **&lt;10 videos** OR scrape fails → **onboarding archetype selector**: **5 example thumbnails**, single tap (~10 s), default **`text_dominant`**.
- **Scenario C:** **Zero videos** → archetype selector + **“Skip for now”** → default **`text_dominant`**.

**Acceptance (spec):** New users always reach **usable outputs** without waiting indefinitely for full channel analysis.

**Current vs target:**

| Item | Today | Target |
|------|--------|--------|
| No taste row | Dashboard picker (text buttons) | Spec: **visual 5-tile** gallery + copy |
| Scenario A UX | Implicit (scrape job) | Surface **progress** (“Analyzing channel…”) and **completion** state |
| Skip path | Not explicit | **Skip** button → create taste with `text_dominant` (or policy default) without picking |
| Placement | Dashboard only | Decide: **project first-time** gate vs settings vs dashboard — **one** primary funnel |

**Engineering tasks (suggested):**

1. **Product copy and routing** — Document the single happy path for each scenario; avoid duplicate pickers (`TasteColdStartPicker` vs future project gate).
2. **5 example assets** — Static images or CDN URLs per archetype (launch set of 6 in spec; **5 tiles** may map to a subset — confirm with design).
3. **`Skip for now`** — `PATCH` minimal body to create taste: `{ archetype: "text_dominant", ... }` with `source: explicit_pref` (or introduce `source: cold_start_default` if you need different learning rules — requires schema/product decision).
4. **Scenario A polling** — Use `GET /api/v1/creator/channel/scrape-status` or existing connection/job status (verify route names in repo) to show “scrape running / done / failed.”
5. **Failure path** — If scrape fails, auto-show Scenario B picker (same component).

**Files likely touched:** `app/dashboard/TasteColdStartPicker.tsx`, `app/dashboard/page.tsx`, possibly `app/project/[id]/page.tsx` or a shared `components/` module, assets under `public/` or remote CDN.

---

### 4.2 P6-B — Explicit preference panel (§6.2)

**Spec excerpt:** `PATCH /api/v1/creator/taste-model`; controls: **archetype**, **face prominence**, **text heaviness**, **colour temperature**; **`source: explicit_pref`**; learning must not override.

**API status:** **Implemented** (see §3.1). **UI status:** **Not** a full settings panel — creators must use API or ad-hoc clients unless another UI exists elsewhere.

**Work:**

1. **Settings page (or account modal)** with:
   - **Archetype** — dropdown / cards matching `THUMBNAIL_ARCHETYPES`.
   - **Face prominence** — slider 0–1 → `face_prominence`.
   - **Text heaviness** — slider → `text_size_ratio` (note API validates **0.5–1.5** in PATCH).
   - **Colour temperature** — radio → `colour_temperature` (`warm` | `neutral` | `cool`).
   - Optional: **contrast** / **font weight** / **font family** (already on PATCH) for parity with stored model.
2. **Load state** — `GET` taste model on mount; handle 404 (redirect to cold start or inline create via PATCH).
3. **Copy** — Align with Phase 5 rule: when `source === explicit_pref`, do not imply thumbnails “trained” these sliders from the selection screen (`docs/thumbnails/phase5_selection_ui_execution_plan.md` §5.2.4).
4. **Semantics decision (engineering):**
   - **Option A (minimal):** Keep current behavior: entire row `explicit_pref` → **no** selection learning. Document clearly in UI (“Manual style — selections won’t update auto style”).
   - **Option B (spec-aligned):** Add **per-field explicit overrides** in DB + merge in `applySelectionToTasteModel` so EMA can still update non-overridden dimensions.

**Acceptance:** Manual preferences **persist** after reload; after synthetic selections in tests, **prove** EMA does not clobber overridden dimensions (per chosen Option A or B).

---

### 4.3 P6-C — Taste model reset (§6.3)

**API:** `POST /api/v1/creator/taste-model/reset` — **shipped**.

**Work:** **Settings UI** — Button “Reset taste to channel baseline” → POST → success toast → refetch `GET` taste. **Edge cases:** No prior scrape → `resetTasteModelToChannelBaseline` behavior (verify `lib/thumbnail/taste/resetTasteModelToChannelBaseline.ts`); show honest messaging.

---

### 4.4 P6-D — Channel rescrape (§6.4)

**API:** `POST /api/v1/creator/channel/rescrape` — **shipped** with weekly guard.

**Work:**

1. **Settings UI** — Trigger rescrape; on **429**, show **retry after** using `retry_after_seconds` from JSON.
2. **403** — Invalid/expired tokens → prompt reconnect (`GET` flow for connect already exists under `app/api/v1/creator/channel/connect/`).
3. **Ops alignment** — Document **worker** backoff + **cache** behavior next to API cap (`worker` channel scrape stages, `createAndEnqueueChannelScrapeJob`).

**Acceptance:** No repeated user clicks can bypass weekly cap; quota incidents unlikely under normal use.

---

### 4.5 P6-E — Oscillation (§6.5)

**Logic:** **Shipped** (`oscillation.ts`). Threshold: **10** selections, **≥4** distinct archetypes in window (see constants in file).

**Work:**

1. **UX** — Expose `learning_paused` and optional oscillation reason from **`mapCreatorTasteModelToContract`** / `GET` taste on **ThumbnailV1Panel** and/or settings (copy: “We paused automatic style updates because selections varied a lot…”).
2. **QA** — Staging script or seed: insert 10 selection events with divergent archetypes → verify pause + history row.

**Spec note:** Doc says “after **10 videos**”; implementation uses **10 selection events** — confirm product alignment or adjust threshold naming in UI.

---

### 4.6 P6-F — Taste history / debug (§6.6)

**API:** `GET /api/v1/creator/taste-model/history` — **shipped**.

**Work:**

1. **Internal-only page** (e.g. `/internal/taste-history` behind auth role or env flag) — Table: `createdAt`, `source`, `reason`, `beforeParams`, `afterParams`, `observed`.
2. **Verify population** — Ensure `applySelectionToTasteModel` and oscillation path always write **`creatorTasteModelUpdateHistory`** where intended (audit Prisma creates).

**Acceptance:** QA can answer **“why did the generator’s taste change?”** using history + job/brief ids if present in `observed`.

---

## 5. Phase 7 — Release candidate

### 5.1 Release gates (`build_plan_full.md` §663–676)

| # | Gate | Verification approach |
|---|------|------------------------|
| 1 | `ThumbnailBrief` + `CreatorTasteModel` validated at runtime | Exercise generate + PATCH with invalid enums; confirm 4xx and logs. |
| 2 | Exactly **4** variants: `safe`, `bold`, `curiosity_gap`, `minimal` | DB + job payload inspection; UI grid. |
| 3 | Track C: code text, contrast, exports | Spot-check outputs; contrast ratio fields on variants. |
| 4 | Background extension: gated, background-only, QA + fallback | Env off for launch **or** enable with review checklist (`implementation_gap_notes.md`). |
| 5 | E2E: generate → select → learn | `scripts/validate-e2e-data.ts` + manual UI; explicit_pref bypass where applicable. |
| 6 | Cold start for 10+ / &lt;10 / 0 | Phase 6-A acceptance tests. |
| 7 | Explicit prefs auditable | DB `source` + history rows + UI copy. |
| 8 | Oscillation stops learning + logs | Synthetic test + `history` + `parameters.learning_paused`. |
| 9 | Taste history/debug for QA | Internal page (Phase 6-F). |

### 5.2 Hardening checklist

- **Observability** — `logThumbnailObs` / structured logs for rescrape, reset, oscillation, generate failures.
- **Alerts** — Optional: YouTube quota errors, queue depth, thumbnail job failure rate.
- **Docs** — `docs/api/openapi-v1-thumbnails.yaml` updated for any new query params or routes.
- **Runbook** — Env vars: `THUMBNAIL_*`, `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE`, Redis, worker startup.

### 5.3 Final QA entry criteria

- `npx tsc --noEmit`, `npm run lint`, `npx prisma migrate status` clean for target branch.
- **`docs/TESTING_full_stack_checklist.md`** completed for staging.
- Phase 6 UI tasks either **done** or **explicitly deferred** with ticket links.

---

## 6. Cross-cutting mitigations (mapped to code/ops)

From **`build_plan_full.md` §622–659**:

| Risk | Mitigation | Repo / ops notes |
|------|------------|------------------|
| YouTube quota | Cache, weekly rescrape, backoff | API route + worker; document limits. |
| Frame extraction speed | Worker queue, FFmpeg | Already worker-based for thumbnail job stages. |
| Vision cost | Max 20 thumbs, cache | Track A analyser paths. |
| Text contrast | Auto-check + fallback | Track C render pipeline. |
| Background extension | Subject-safe, QA, fallback | Stub until enabled — **Phase 7 decision**. |
| Taste divergence | Oscillation | `oscillation.ts`. |

---

## 7. Final testing matrix

### 7.1 Automated / static

- Typecheck, lint, Prisma client generate, migration status.

### 7.2 Full stack (from `docs/TESTING_full_stack_checklist.md`)

- App + worker + Redis + Postgres + S3; artifact pipeline; Track B/C thumbnail job; channel connect when testing Track A.

### 7.3 Phase 6 feature tests

| ID | Scenario | Steps | Expected |
|----|-----------|--------|----------|
| T6.1 | Cold start — pick archetype | 404 taste → open picker → choose archetype | 200 PATCH; GET returns taste; generate uses strategy with taste |
| T6.2 | Cold start — skip | Click Skip (once built) | `text_dominant` (or policy) row exists |
| T6.3 | Explicit prefs | PATCH sliders → reload → generate | Brief/style fields reflect overrides |
| T6.4 | Learning vs explicit | `explicit_pref` row → select variant | No EMA update (current behavior) — document |
| T6.5 | Reset | POST reset | Baseline from scrape or documented fallback |
| T6.6 | Rescrape | POST twice within week | Second returns 429 + retry |
| T6.7 | Oscillation | 10 divergent selections | `learning_paused`; history row |
| T6.8 | History | GET history | Rows for updates and oscillation |

### 7.4 Regression (thumbnail product)

- Generate limits, regenerate cap, abandon, selection, downloads, hybrid URLs (`phase4` behavior).

---

## 8. Milestones and sequencing

| Milestone | Contents | Exit |
|-----------|-----------|------|
| **M1** | P6-A routing + 5-tile + skip; P6-C + P6-D UI | Cold start + settings parity with APIs for reset/rescrape |
| **M2** | P6-B explicit panel + copy; optional per-field semantics (decision) | Spec §6.2 acceptance |
| **M3** | P6-E UX + P6-F internal page + Phase 7 gates + testing | Release candidate |

**Dependency note:** Cold start (M1) can ship before fine-grained explicit overrides (M2 Option B).

---

## 9. Explicit out of scope

- **Full diffusion** thumbnail generation (spec: deterministic Track C + optional **background-only** AI).
- **15 archetype templates** (Appendix A in product doc) — launch uses **6** archetypes in contract.
- **Replacing** Sharp/heuristic frame scoring with MediaPipe unless a separate initiative is approved (`implementation_gap_notes.md`).

---

## 10. Reference index (files and endpoints)

### 10.1 Key files

| Concern | Path |
|---------|------|
| Taste PATCH / GET | `app/api/v1/creator/taste-model/route.ts` |
| Reset | `app/api/v1/creator/taste-model/reset/route.ts` |
| History | `app/api/v1/creator/taste-model/history/route.ts` |
| Rescrape | `app/api/v1/creator/channel/rescrape/route.ts` |
| Learning | `lib/thumbnail/learning/applySelectionToTasteModel.ts` |
| Oscillation | `lib/thumbnail/learning/oscillation.ts` |
| Cold start UI | `app/dashboard/TasteColdStartPicker.tsx` |
| Thumbnail v1 UI | `app/project/[id]/ThumbnailV1Panel.tsx` |
| Gaps vs spec | `docs/thumbnails/implementation_gap_notes.md` |
| OpenAPI | `docs/api/openapi-v1-thumbnails.yaml` |
| Full-stack testing | `docs/TESTING_full_stack_checklist.md` |

### 10.2 Related roadmap docs

- `docs/thumbnails/phase5_selection_ui_execution_plan.md` — explicit override copy (§5.2.4).
- `docs/thumbnails/phase4_integration_execution_plan.md` — what Phase 4 did **not** include (cold start deferred).

---

*Last updated: generated as the detailed Phase 6 + Phase 7 + testing plan for repurpo. Keep in sync with `build_plan_full.md` if §6 wording changes.*
