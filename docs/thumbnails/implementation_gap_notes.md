# Thumbnail pipeline — implementation notes vs product spec

This file records deliberate differences and follow-ups relative to `thumbnail_feature_plan.docx` and `build_plan_full.md`.

## Track B — frame scoring

- **Doc reference:** MediaPipe-style face detection for the 5D scorer.
- **Implementation:** `lib/thumbnail/trackb/frame-scoring.ts` uses **Sharp-derived heuristics** (edge/center signals, Laplacian-style sharpness, lighting, composition, transcript proximity). This is deterministic and dependency-light; treat “MediaPipe” in old checklists as **aspirational** unless we add a native/MediaPipe pipeline later.

## Track C — background AI extension

- **Doc:** Optional background-only generative extension with QA and fallback.
- **Implementation:** `lib/thumbnail/background/background-extension.ts` is a **stub**: gated by `THUMBNAIL_BG_EXTENSION_ENABLED`; when “needed,” QA fails through to **solid/blur** fallback. No image model calls in this path yet.

## Explicit preferences vs learning

- **Doc:** Per-dimension overrides that learning must not clobber.
- **Implementation:** `parameters.explicit_dimensions` lists pinned fields (set from keys present in `PATCH /api/v1/creator/taste-model`). Selection learning **skips EMA only for those dimensions**; `source` stays `explicit_pref` when any explicit pins exist. **Legacy:** rows with `source === 'explicit_pref'` and **no** `explicit_dimensions` array still get **full** learning skip (migration-safe).

## Oscillation (Phase 6.5 in build plan)

- **Implemented:** `lib/thumbnail/learning/oscillation.ts` — after **10** recent `user_selection` events, if **≥4 distinct** brief archetypes appear, learning pauses, archetype snaps toward `parameters.scrape_baseline_archetype` (from last channel scrape / reset), and `learning_paused` is exposed on the taste contract.

## Cold start (Phase 6.1)

- **Implemented:** `app/dashboard/TasteColdStartPicker.tsx` when `GET /api/v1/creator/taste-model` returns **404** — **five visual archetype tiles** (`ArchetypeTileVisual.tsx`), **Skip for now** → `text_dominant`, `PATCH` as **`explicit_pref`**; **channel scrape** progress banner via `GET /api/v1/creator/channel/scrape-status` when job is `queued`/`scraping`; remaining archetypes in a secondary row; link to **`/dashboard/settings`**.

## Explicit preferences UI (Phase 6.2)

- **Implemented:** `app/dashboard/settings/page.tsx` + `ThumbnailStyleSettings.tsx` — archetype, face prominence, text heaviness, colour temperature, contrast, font weight; **Save** → `PATCH`; **Reset** → `POST .../reset`; **Rescrape** → `POST .../channel/rescrape` with weekly-cap messaging.

## Internal taste history (Phase 6.6)

- **Implemented:** `app/internal/taste-history` — table of `GET /api/v1/creator/taste-model/history` gated by `lib/internal-tools.ts` (`INTERNAL_TOOLS_ENABLED` or `INTERNAL_TOOLS_EMAILS`). Middleware protects `/internal` for signed-in users.

## API documentation

- **Source of truth for HTTP:** `docs/api/openapi-v1-thumbnails.yaml` (updated for generate conflicts, video summary, abandon, `sub_text`).

## Operational limits

- **Generate:** `POST /api/v1/thumbnails/generate` enforces completed-job cap (1 + 3 regenerates), in-flight uniqueness, and **failed jobs per video per 24h** to limit queue abuse.
