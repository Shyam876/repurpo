import type { EnhancementTemplate } from "../../contracts/ThumbnailBriefHybrid";

/** Blueprint §14.3 — pre vs post subject. */
export const TEMPLATE_SPLIT: Record<EnhancementTemplate, "pre" | "post"> = {
  colour_glow: "pre",
  speed_lines: "pre",
  particle_burst: "pre",
  halftone_bg: "pre",
  hard_white_outline: "post",
  drop_shadow: "post",
  rim_light: "post",
  neon_outline: "post",
  vignette_clean: "post",
  cinematic_grade: "post",
};

export function splitEnhancementOrder(templates: EnhancementTemplate[]): {
  pre: EnhancementTemplate[];
  post: EnhancementTemplate[];
} {
  const pre: EnhancementTemplate[] = [];
  const post: EnhancementTemplate[] = [];
  for (const t of templates) {
    const side = TEMPLATE_SPLIT[t] ?? "post";
    if (side === "pre") pre.push(t);
    else post.push(t);
  }
  return { pre, post };
}

/** Alias map §14.4 */
export function canonicalEnhancementName(raw: string): EnhancementTemplate | null {
  const map: Record<string, EnhancementTemplate> = {
    colour_grade_cinematic: "cinematic_grade",
    colour_grade_clean: "cinematic_grade",
    colour_grade_split: "cinematic_grade",
    colour_grade_neon: "cinematic_grade",
    god_ray: "cinematic_grade",
    selective_blur: "vignette_clean",
  };
  return map[raw] ?? (raw as EnhancementTemplate);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function drawStar(
  ctx: import("sharp").Sharp | null,
  _center: { x: number; y: number },
  _radius: number,
  _fillRgba: string
): void {
  void ctx;
  // Canvas path used in particle_burst when node-canvas present; Sharp path uses overlays in composite.
}
