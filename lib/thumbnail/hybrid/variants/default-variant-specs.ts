import type { VariantSpec } from "../../contracts/ThumbnailBriefHybrid";

/** Four distinct variant specs (blueprint §17 — differ by template keys + enhancements + text templates). */
export function defaultVariantSpecs(): VariantSpec[] {
  return [
    {
      variant_type: "safe",
      enhancement_templates: ["vignette_clean", "drop_shadow", "hard_white_outline"],
      text_template_id: "minimal_clean",
    },
    {
      variant_type: "bold",
      enhancement_templates: ["colour_glow", "speed_lines", "neon_outline"],
      text_template_id: "bold_bottom_bar",
    },
    {
      variant_type: "curiosity_gap",
      enhancement_templates: ["particle_burst", "halftone_bg", "rim_light"],
      text_template_id: "question_format",
    },
    {
      variant_type: "minimal",
      enhancement_templates: ["cinematic_grade", "vignette_clean"],
      text_template_id: "clean_floating_left",
    },
  ];
}
