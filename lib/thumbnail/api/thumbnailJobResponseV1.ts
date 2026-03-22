import type { ThumbnailArchetype, ThumbnailVariantType } from "@/lib/thumbnail/contracts/ThumbnailBrief";

const VARIANT_ORDER = ["safe", "bold", "curiosity_gap", "minimal"] as const;

export type ThumbnailVariantV1 = {
  variant_id: string;
  type: ThumbnailVariantType;
  preview_url: string;
  download_url: string;
  headline_text: string;
  /** Secondary line when present (brief or per-variant override). */
  sub_text?: string;
  archetype: ThumbnailArchetype;
  brief_id: string;
};

/**
 * §7.4 + hybrid: same-origin preview/download paths (redirect to S3 on request).
 * Presigning here on every job poll caused blank tiles when list-time signing failed or env differed.
 * IG/LI still use GET .../download?format=
 */
export function buildThumbnailVariantsV1Payload(options: {
  briefId: string;
  archetype: ThumbnailArchetype;
  headlineText: string;
  subText?: string | null;
  variantIdsOrdered: string[];
  rows: Array<{
    id: string;
    variantType: string;
    headlineTextOverride: string | null;
    subTextOverride: string | null;
    imageStorageKey: string | null;
    renders: Array<{ format: string; storageKey: string }>;
  }>;
}): ThumbnailVariantV1[] {
  const headlineBase = options.headlineText;

  const useJobOrder = options.variantIdsOrdered.length > 0;
  let filtered = useJobOrder
    ? options.rows.filter((r) => options.variantIdsOrdered.includes(r.id))
    : options.rows;
  // Stale or empty job.variantIds should not drop all rows for a completed brief.
  if (useJobOrder && filtered.length === 0 && options.rows.length > 0) {
    filtered = options.rows;
  }

  const sorted = useJobOrder && filtered.some((r) => options.variantIdsOrdered.includes(r.id))
    ? [...filtered].sort(
        (a, b) => options.variantIdsOrdered.indexOf(a.id) - options.variantIdsOrdered.indexOf(b.id)
      )
    : [...filtered].sort((a, b) => {
        const ia = VARIANT_ORDER.indexOf(a.variantType as (typeof VARIANT_ORDER)[number]);
        const ib = VARIANT_ORDER.indexOf(b.variantType as (typeof VARIANT_ORDER)[number]);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });

  const out: ThumbnailVariantV1[] = [];

  for (const v of sorted) {
    const headline_text = v.headlineTextOverride ?? headlineBase;
    const sub_text =
      (v.subTextOverride && v.subTextOverride.trim()) ||
      (options.subText && options.subText.trim()) ||
      undefined;
    const youtubeRender = v.renders.find((r) => r.format === "youtube");
    const hasAsset = Boolean(youtubeRender?.storageKey ?? v.imageStorageKey);
    const path = `/api/v1/thumbnails/${v.id}/preview`;
    const preview_url = hasAsset ? path : "";
    const download_url = hasAsset ? path : "";

    out.push({
      variant_id: v.id,
      type: v.variantType as ThumbnailVariantType,
      preview_url,
      download_url,
      headline_text,
      ...(sub_text ? { sub_text } : {}),
      archetype: options.archetype,
      brief_id: options.briefId,
    });
  }

  return out;
}
