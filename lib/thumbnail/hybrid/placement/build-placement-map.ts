import type { ThumbnailArchetype } from "../../contracts/ThumbnailBrief";
import type { PlacementMap, Rect } from "../../contracts/ThumbnailBriefHybrid";
import type { ForegroundAsset } from "../../contracts/ThumbnailBriefHybrid";
import { ARCHETYPE_LAYOUTS, type ArchetypeLayoutDef } from "./archetype-layouts";

const W = 1280 as const;
const H = 720 as const;

function buildTextZone(
  layout: ArchetypeLayoutDef,
  canvas: { width: number; height: number },
  textSizeRatio: number
): PlacementMap["text_zone"] {
  const tw = canvas.width;
  const th = canvas.height;
  const pos = layout.text_zone.position;
  let zone: Rect;
  switch (pos) {
    case "left_third": {
      const wr = (layout.text_zone.width_ratio ?? 0.36) * (0.85 + textSizeRatio * 0.15);
      zone = { x: 0, y: 0, width: Math.round(tw * wr), height: th };
      break;
    }
    case "right_third": {
      const wr = (layout.text_zone.width_ratio ?? 0.38) * (0.85 + textSizeRatio * 0.15);
      zone = { x: tw - Math.round(tw * wr), y: 0, width: Math.round(tw * wr), height: th };
      break;
    }
    case "top_bar": {
      const h = Math.round(th * (layout.text_zone.height_ratio ?? 0.28));
      zone = { x: 0, y: 0, width: tw, height: h };
      break;
    }
    case "bottom_bar": {
      const hBar = Math.round(th * (layout.text_zone.height_ratio ?? 0.18));
      zone = { x: 0, y: th - hBar, width: tw, height: hBar };
      break;
    }
    case "center_band":
    default: {
      const band = Math.round(th * 0.22);
      zone = { x: 0, y: Math.round((th - band) / 2), width: tw, height: band };
      break;
    }
  }
  return {
    ...zone,
    avoid_rects: [],
    contrast_treatment: "shadow",
  };
}

function placeSubjectZone(options: {
  layout: ArchetypeLayoutDef;
  asset: ForegroundAsset;
  index: number;
  faceProminence: number;
}): PlacementMap["subject_zones"][number] {
  const { layout, index } = options;
  const sw = Math.round(W * layout.subject_width_ratio * (0.9 + options.faceProminence * 0.1));
  const sh = Math.round(H * layout.subject_height_ratio);

  let x = 0;
  let y = 0;
  if (layout.subject_anchor === "left") {
    x = 40 + index * 24;
  } else if (layout.subject_anchor === "right") {
    x = W - sw - 40 - index * 24;
  } else {
    x = Math.round((W - sw) / 2);
  }

  if (layout.v_align === "top") y = 32;
  else if (layout.v_align === "bottom") y = H - sh - 32;
  else y = Math.round((H - sh) / 2);

  return {
    asset_id: options.asset.asset_id,
    x,
    y,
    width: sw,
    height: sh,
    scale: 1,
    h_align:
      layout.subject_anchor === "left" ? "left" : layout.subject_anchor === "right" ? "right" : "centre",
    v_align: layout.v_align,
  };
}

export function deriveQuietZonesFromLayout(textZone: Rect): Rect[] {
  return [
    { x: 0, y: 0, width: W, height: Math.max(0, textZone.y - 1) },
    { x: 0, y: textZone.y + textZone.height, width: W, height: Math.max(0, H - (textZone.y + textZone.height)) },
  ];
}

export function buildPlacementMap(input: {
  archetype: ThumbnailArchetype;
  foreground_assets: ForegroundAsset[];
  text_size_ratio: number;
  face_prominence: number;
}): PlacementMap {
  if (input.foreground_assets.length === 0) {
    throw new Error("buildPlacementMap requires at least one foreground asset");
  }
  const layout = ARCHETYPE_LAYOUTS[input.archetype] ?? ARCHETYPE_LAYOUTS.face_forward;
  const text_zone = buildTextZone(layout, { width: W, height: H }, input.text_size_ratio ?? 0.6);
  const subject_zones = input.foreground_assets.map((a, i) =>
    placeSubjectZone({
      layout,
      asset: a,
      index: i,
      faceProminence: input.face_prominence ?? 0.5,
    })
  );

  const face_exclusion_rects: Rect[] = [];
  for (const z of subject_zones) {
    face_exclusion_rects.push({
      x: z.x + Math.floor(z.width * 0.25),
      y: z.y + Math.floor(z.height * 0.08),
      width: Math.floor(z.width * 0.5),
      height: Math.floor(z.height * 0.35),
    });
  }

  return {
    canvas_width: W,
    canvas_height: H,
    subject_zones,
    text_zone,
    quiet_zones: deriveQuietZonesFromLayout(text_zone),
    face_exclusion_rects,
  };
}
