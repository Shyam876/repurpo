# Architecture alignment: `build_plan_full.md` + `thumbnail_feature_plan.docx`

This document states how the **repurpo** implementation maps to the **three-track** architecture and where differences are **intentional** or **future work**.

## Aligned (core architecture)

| Concept | Spec | Implementation |
|--------|------|----------------|
| **ThumbnailBrief** boundary | Single JSON contract between tracks | `lib/thumbnail/contracts/ThumbnailBrief.ts` + Prisma `thumbnail_briefs` |
| **CreatorTasteModel** | Channel scrape + learning | `lib/thumbnail/contracts/CreatorTasteModel.ts` + `creator_taste_models` |
| **Track A** | Scrape + vision analysis → taste | Worker channel scrape + `aggregate-creator-taste-model-from-channel-scrape` |
| **Track B** | Frames + transcript → strategy brief | `lib/thumbnail/trackb/strategy-generator.ts`, `thumbnail-generation-job.ts` |
| **Track C** | Deterministic composer, code text, contrast | `composeTrackCVariant` / `lib/thumbnail/render/` |
| **4 variants** | `safe`, `bold`, `curiosity_gap`, `minimal` | Enforced in worker + DB |
| **Learning** | EMA α=0.3, lock, abandonment, oscillation | `applySelectionToTasteModel`, `oscillation.ts`, abandon API |
| **Explicit prefs** | Overrides; learning must not clobber pinned dims | `parameters.explicit_dimensions` + per-field skip in learning; legacy full-lock if `explicit_pref` and no list |
| **APIs** | `/api/v1/thumbnails/...`, taste routes | Implemented (see `docs/api/openapi-v1-thumbnails.yaml` where covered) |
| **Cold start** | 3 scenarios + picker | Dashboard picker + settings + scrape status |
| **Internal debug** | History | `/internal/taste-history` when `INTERNAL_TOOLS_*` set |

## Intentional differences (documented)

| Topic | Spec wording | Code |
|-------|----------------|------|
| **Frame scoring** | MediaPipe / 5D face | Sharp/heuristic scorer (`lib/thumbnail/trackb/frame-scoring.ts`) — same role, lighter deps |
| **Oscillation** | “~10 videos” | Last **10 selection events**, ≥**4** distinct brief archetypes — same intent, operational definition |
| **Background AI** | Optional fal/SDXL for extension only | **Stub** + env gate (`lib/thumbnail/background/background-extension.ts`); safe fallback always |
| **Legacy thumbnails** | — | `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE` cutover; Track B/C is canonical |

## Hybrid pipeline (segmentation + Flux + coherence)

Implementation blueprint (modules, migrations, APIs, queue, fallbacks): **`hybrid_pipeline_implementation_blueprint.md`**. Update this alignment table when hybrid stages land in `lib/thumbnail/hybrid/` and `worker/stages/`.

## Optional / backlog (not blocking architecture)

- **Production background extension**: wire image model + QA batch (50+ examples) per spec risk section.
- **OpenAPI**: extend YAML for taste-model PATCH/GET/history if clients need machine-readable contracts.
- **MediaPipe** (optional): replace or augment heuristics if product requires face landmarks.

## Release gates (`build_plan_full.md` §665–678)

Use **`docs/runbooks/phase7-release-qa.md`** and **`docs/TESTING_full_stack_checklist.md`** to verify each gate in staging/production.

---

*Last updated with per-dimension `explicit_dimensions` learning semantics.*
