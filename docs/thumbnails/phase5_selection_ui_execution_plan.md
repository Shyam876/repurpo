# Phase 5 — Selection UI + Learning Loop UX + Regenerate/Edit (Weeks 7–8)

This document is the **Phase 5 implementation blueprint**. It extends the summary in `docs/thumbnails/build_plan_full.md` §5 and stays aligned to:

- `thumbnail_feature_plan.docx` — **§6.3 Selection UI**, **§3.3 Taste Model Update Loop**, **§6.1** Step 5 (selection / regenerate / downloads), **§7** API usage, **§7.4** job status.
- **Phase 4** (`docs/thumbnails/phase4_integration_execution_plan.md`) — §7 endpoints must already be live; Phase 5 is the **full** doc selection experience on top of the **minimal** Phase 4 UI.

**Phase 5 window:** Weeks 7–8 per `build_plan_full.md`.

---

## 1) Phase 5 Goal

Ship the **complete** thumbnail selection surface from the architecture doc: **2×2 labeled grid**, **regenerate cap**, **inline text edit** (Track C re-render only), **format tabs** for downloads, **polished job/progress UX**, and **client-side behaviors** that match the **learning loop** (select, abandonment soft signal, async taste updates).

**Exit gate:** Creators can complete the flow with clarity (no infinite loading), downloads work per the **hybrid URL** rule, regeneration is cost-bounded, and selection/abandonment events match backend semantics.

---

## 2) Relationship to Phase 4


| Topic        | Phase 4 (done first)                                  | Phase 5 (this doc)                                                  |
| ------------ | ----------------------------------------------------- | ------------------------------------------------------------------- |
| **APIs**     | All §7 routes, §7.4 job schema, hybrid `download_url` | Consume only; no contract drift                                     |
| **UI**       | Minimal grid, select, downloads                       | Full doc UX: labels, regen cap, inline edit, tabs, job UX polish    |
| **Learning** | Backend EMA, lock, abandonment logging                | Wire UI events + copy; optional taste-model read for “locked” hints |


---

## 3) Architecture Invariants (Do Not Drift)

These match `phase4_integration_execution_plan.md` §4 and `thumbnail_feature_plan.docx`:

1. `**ThumbnailBrief`** remains the breaking boundary; UI does not invent briefs or variant parameters client-side.
2. **Exactly four variants** per brief: `safe` | `bold` | `curiosity_gap` | `minimal`.
3. **Text in pixels** = Track C only. **Inline edit** uses `POST /api/v1/thumbnails/{variant_id}/text` → **re-render only**, not a new strategy/brief call.
4. **Regenerate** = new generation job (`POST /api/v1/thumbnails/generate` for same `video_id`), with **max 3 regenerates per video** (cost control).
5. **Hybrid downloads:** `GET .../job/{job_id}` exposes `**download_url`** = **YouTube 1280×720**; Instagram / LinkedIn via `**GET .../{variant_id}/download?format=instagram|linkedin`** (optional `format=youtube` for a single code path).
6. **Route shape:** list variants with `**GET /api/v1/thumbnails/video/{video_id}`** (Phase 4 collision-safe path), not the ambiguous `GET .../thumbnails/{video_id}` from the Word doc table.
7. **Auth / ownership:** same as Phase 4 — Bearer + video ownership on generate/list/select/download.

---

## 4) Milestone P5-A — Selection UI (doc §6.3 + build §5.1)


| ID        | Task                                                                                                                                                                                                                     | Source           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| **5.1.1** | **2×2 grid** — four cells; bind previews from `**preview_url`** on each variant (job payload or list endpoint).                                                                                                          | §6.3; §7.4       |
| **5.1.2** | **Desktop layout** — each tile **≥ ~580px wide** at full desktop width; responsive collapse without breaking labels and actions.                                                                                         | §6.3             |
| **5.1.3** | **Labels** — Safe, Bold, Curiosity, Minimal mapped from API `type` (`safe`, `bold`, `curiosity_gap`, `minimal`). Do not use raw indices as primary labels.                                                               | §6.3             |
| **5.1.4** | **Headline under each preview** — bind `headline_text`; after successful text edit, show updated copy (optimistic or refetch).                                                                                           | §6.3             |
| **5.1.5** | **Single-click select** → `POST /api/v1/thumbnails/{variant_id}/select`. **No confirmation modal**; selection reversible elsewhere (e.g. content kit) per product rules.                                                 | §6.3; §7.1       |
| **5.1.6** | **Regenerate** — `POST /api/v1/thumbnails/generate` with same `video_id`; new `job_id`. Enforce **max 3 regenerates per video** in UI (disable + explanation when exhausted); align with server-side count if persisted. | §6.3; build §5.1 |
| **5.1.7** | **Inline edit** — headline (required in spec); **sub_text** if surfaced — `POST /api/v1/thumbnails/{variant_id}/text` only (**Track C re-render**).                                                                      | §6.3; §7.1       |
| **5.1.8** | **Download UX** — **tabs**: YouTube (1280×720) | Instagram (1080×1080) | LinkedIn (1200×628). YouTube: job `download_url` or `GET .../download?format=youtube`. Other formats: `GET .../download?format=instagram        | linkedin`.       |
| **5.1.9** | **Edge states** — loading, partial failure, empty variants, expired signed URLs (refresh strategy).                                                                                                                      | Product          |


**Acceptance:** Selection and text-edit events match backend contracts; regen cap enforced; no duplicate concurrent actions without clear UX.

---

## 5) Milestone P5-B — Selection → Taste Model Behavior (doc §3.3 + build §5.2)

Backend logic (EMA `alpha=0.3`, archetype lock, abandonment, `explicit_pref`) is implemented in earlier phases; Phase 5 **verifies UX and signals**.


| ID        | Task                                                                                                                                                                                        | Source             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| **5.2.1** | **Async taste update** — after select, do not block the user on taste persistence; optional non-blocking confirmation (“Style preferences updated”).                                        | §6.1; §3.3         |
| **5.2.2** | **Abandonment** — if the user leaves without selecting (navigate away, close), emit the **soft-negative** path the API expects (e.g. beacon/event). **No per-variant penalty** in UI logic. | §3.3.1; build §5.2 |
| **5.2.3** | **Archetype lock** (3 consecutive same archetype) — optional: read `GET /api/v1/creator/taste-model` to show copy or badges (“Exploring locked to your style”) if product wants it.         | §3.3.1             |
| **5.2.4** | **Explicit overrides** — if dimensions are `explicit_pref`, UI copy must not imply they were learned from this screen (full prefs **Phase 6**).                                             | §3.3.2             |


**Acceptance:** Taste updates remain **auditable** server-side; UI does not contradict EMA / lock / abandonment / explicit-pref semantics.

---

## 6) Milestone P5-C — Job Status UX (doc §7.4 + build §5.3)


| ID        | Task                                                                                                                                  | Source                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **5.3.1** | Show all **status** values: `queued` → `extracting_frames` → `scoring` → `generating_brief` → `composing` → `complete` | `failed`.    | §7.4                        |
| **5.3.2** | Show `**progress`** and `**estimated_seconds_remaining**` when present; on `**failed**`, show `**error**` — no infinite spinner.      | §7.4                        |
| **5.3.3** | **Polling vs SSE** — choose one consistent with the rest of the app; backoff; stop on terminal states.                                | build §5.3; §9 feature list |
| **5.3.4** | **Concurrent jobs** — if user regenerates while a job runs, avoid confusing two grids (e.g. show latest job, or queue state clearly). | §6.3 regen                  |


**Acceptance:** Users always see either progress, completion with variants, or a clear failure.

---

## 7) Explicitly Out of Scope (Phase 6)

Do not expand Phase 5 into these (per `build_plan_full.md` §6):

- **Cold-start onboarding** (10+ videos, fewer than 10 videos, or zero videos archetype picker) — Phase 6.1.
- **Full explicit preference panel** (archetype dropdown, sliders, colour) — Phase 6.2. *(The Word doc §9 schedules explicit prefs UI in weeks 7–8; this repo’s roadmap keeps it Phase 6 — pull forward only if product explicitly reprioritizes.)*
- `**POST .../channel/rescrape`** UX beyond what settings may already expose — Phase 6.4.
- **Oscillation detection** and **taste history / debug** for creators — Phase 6.5–6.6.

---

## 8) Deliverables Checklist

### UI / UX

- 2×2 grid with **Safe / Bold / Curiosity / Minimal** labels
- **≥ ~580px** tile width at full desktop (responsive)
- **Headline** under each preview; **single-click** select; **no** confirm modal
- **Regenerate** with **max 3 per video** (UI + alignment with server if applicable)
- **Inline** headline edit (+ **sub_text** if shown) via **text** endpoint only
- Download **tabs** + hybrid URL strategy (YouTube from job + per-format download route)
- **Job** progress, **terminal failure** with `error`, no infinite loading
- **Abandonment** signal when leaving without selection (soft, per archetype backend rules)

### Architecture

- No client-side “fake” variants; **four typed variants** from API only
- **List route** `GET /api/v1/thumbnails/video/{video_id}` (not ambiguous `.../thumbnails/{id}`)
- Text changes do **not** trigger strategy generator — only **Track C** via `POST .../text`

---

## 9) Suggested Sequencing


| Week       | Focus                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| **Week 1** | P5-A: grid, labels, headlines, select, downloads with hybrid URLs; P5-C: job states + errors                 |
| **Week 2** | P5-A: regenerate cap + concurrent job UX; inline text edit; P5-B: abandonment + async messaging; polish + QA |


Adjust to team capacity; **job UX (P5-C)** should ship early so the rest of the screen is testable against real polling.

---

## 10) References

- `docs/thumbnails/build_plan_full.md` — Phase 5 summary §5.
- `docs/thumbnails/phase4_integration_execution_plan.md` — §7 APIs, hybrid downloads, minimal vs full UI split.
- `thumbnail_feature_plan.docx` — §6.3, §3.3, §6.1, §7, §7.4, §9 feature list.
- `docs/thumbnails/phase3_trackC_execution_plan.md` — multi-format sizes and Track C rules.
- `docs/api/openapi-v1-thumbnails.yaml` — request/response shapes (if present).
- **DB smoke after manual UI:** `npm run db:validate-e2e -- <userId> <projectId> --phase5-only` (`scripts/validate-e2e-data.ts` — Phase 4 + Phase 5 gates). See `docs/TESTING_full_stack_checklist.md` §3.

