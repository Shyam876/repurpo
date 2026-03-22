import type { ThumbnailArchetype } from "../../contracts/ThumbnailBrief";

export type TextZonePosition =
  | "left_third"
  | "right_third"
  | "bottom_bar"
  | "top_bar"
  | "center_band";

export interface ArchetypeLayoutDef {
  subject_anchor: "left" | "right" | "center";
  subject_width_ratio: number;
  subject_height_ratio: number;
  v_align: "top" | "centre" | "bottom";
  text_zone: { position: TextZonePosition; height_ratio?: number; width_ratio?: number };
}

export const ARCHETYPE_LAYOUTS: Record<ThumbnailArchetype, ArchetypeLayoutDef> = {
  face_forward: {
    subject_anchor: "right",
    subject_width_ratio: 0.42,
    subject_height_ratio: 0.88,
    v_align: "centre",
    text_zone: { position: "left_third", width_ratio: 0.38 },
  },
  text_dominant: {
    subject_anchor: "center",
    subject_width_ratio: 0.36,
    subject_height_ratio: 0.55,
    v_align: "bottom",
    text_zone: { position: "top_bar", height_ratio: 0.28 },
  },
  split_panel: {
    subject_anchor: "left",
    subject_width_ratio: 0.48,
    subject_height_ratio: 0.78,
    v_align: "centre",
    text_zone: { position: "bottom_bar", height_ratio: 0.18 },
  },
  cinematic_wide: {
    subject_anchor: "left",
    subject_width_ratio: 0.38,
    subject_height_ratio: 0.72,
    v_align: "bottom",
    text_zone: { position: "right_third", width_ratio: 0.4 },
  },
  product_focus: {
    subject_anchor: "center",
    subject_width_ratio: 0.45,
    subject_height_ratio: 0.62,
    v_align: "centre",
    text_zone: { position: "bottom_bar", height_ratio: 0.2 },
  },
  curiosity_gap: {
    subject_anchor: "right",
    subject_width_ratio: 0.4,
    subject_height_ratio: 0.8,
    v_align: "centre",
    text_zone: { position: "left_third", width_ratio: 0.42 },
  },
};
