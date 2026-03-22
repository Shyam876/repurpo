export type SubjectPipelineMode = "person_crop" | "alpha_segment";

/**
 * How foreground subjects are prepared for the hybrid compositor.
 * - person_crop (default): detect person → rectangular crop → opaque PNG.
 * - alpha_segment: SAM2 + local alpha mask (legacy).
 *
 * @see THUMBNAIL_SUBJECT_MODE in .env.example
 */
export function getSubjectPipelineMode(): SubjectPipelineMode {
  const v = process.env.THUMBNAIL_SUBJECT_MODE?.trim().toLowerCase();
  if (v === "segment" || v === "alpha_segment" || v === "mask" || v === "sam2") {
    return "alpha_segment";
  }
  return "person_crop";
}
