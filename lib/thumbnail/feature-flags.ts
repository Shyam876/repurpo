/**
 * Server-only flags for Track B/C (ThumbnailGenerationJob) vs legacy processJob thumbnail stage.
 * Set `THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE=true` to enforce Phase 4 cutover (API + UI use public config).
 */
export function isLegacyProcessJobThumbnailsDisabled(): boolean {
  const v = process.env.THUMBNAIL_DISABLE_LEGACY_GEMINI_STAGE?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

/** Hybrid segmentation → Flux → composite → coherence → code text (blueprint). */
export function isHybridThumbnailPipelineEnabled(): boolean {
  const v = process.env.THUMBNAIL_HYBRID_ENABLED?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}
