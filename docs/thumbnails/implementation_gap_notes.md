# Implementation gap notes (hybrid pipeline)

Delta log vs `hybrid_pipeline_implementation_blueprint.md`. Record intentional deviations here.

## Phase 0 decisions (blueprint §5)

| ID | Decision | Notes |
|----|-----------|--------|
| D1 | **fal.ai** for SAM2 + Flux | Uses `@fal-ai/client`; slugs overridable via `FAL_SAM2_MODEL`, `FAL_FLUX_*`. |
| D2 | **Anthropic** optional for person-in-bg QA | `THUMBNAIL_VISION_QA_ENABLED=true` + `ANTHROPIC_API_KEY`; image sent as base64. |
| D3 | **Node Sharp** for UI frame classifier | No Python sidecar; Appendix E heuristics in `ui-frame-classifier.ts`. |
| D4 | **Single worker job** orchestrator | No BullMQ FlowProducer child jobs; `runHybridPipelineForBrief` runs stages sequentially. |
| D5 | Regen limit | `THUMBNAIL_REGEN_LIMIT` (default 3) enforced on `POST .../brief/[brief_id]/regenerate`. |
| D6 | Text edit | Post-generation re-render via `POST .../text` and `.../text-template` (hybrid uses composite post-coherence). |
| D7 | **EMA α = 0.25** | Selection learning merge to align with blueprint where noted; existing `applySelectionToTasteModel` still uses 0.3 until merged in a follow-up. |

## Placement / parallelism (§13)

- **v1:** Background generation does not wait on segmentation aspect ratio; placement map refines subject scaling after segmentation.

## UI classifier (§10.10)

- Included optional `colour_std` term weight `0.05` in `ui-frame-classifier.ts`.

## API paths

- Regenerate: `POST /api/v1/thumbnails/brief/[brief_id]/regenerate` (explicit `brief` segment to avoid clashing with `[variant_id]` routes).
