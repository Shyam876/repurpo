/**
 * Per-dimension explicit preference locks (thumbnail_feature_plan.docx §3.3.2).
 * Stored in `creator_taste_models.parameters.explicit_dimensions: string[]`.
 * Selection learning skips updates only for listed dimensions.
 */

export const TASTE_EXPLICIT_DIMENSION_IDS = [
  "archetype",
  "face_prominence",
  "text_size_ratio",
  "colour_temperature",
  "contrast_level",
  "font_weight",
  "font_family",
] as const;

export type TasteExplicitDimensionId = (typeof TASTE_EXPLICIT_DIMENSION_IDS)[number];

/** Request JSON keys (snake_case) → canonical dimension id */
export const BODY_KEY_TO_DIMENSION: Record<string, TasteExplicitDimensionId | undefined> = {
  archetype: "archetype",
  archetype_confidence: "archetype", // pinning archetype also pins confidence moves from learning
  face_prominence: "face_prominence",
  text_size_ratio: "text_size_ratio",
  colour_temperature: "colour_temperature",
  contrast_level: "contrast_level",
  font_weight: "font_weight",
  font_family: "font_family",
};

function arrayFromDimensionSet(keys: Set<string>): TasteExplicitDimensionId[] {
  const out: TasteExplicitDimensionId[] = [];
  keys.forEach((k) => {
    if ((TASTE_EXPLICIT_DIMENSION_IDS as readonly string[]).includes(k)) {
      out.push(k as TasteExplicitDimensionId);
    }
  });
  return out;
}

export function dimensionsFromPatchBody(body: Record<string, unknown>): TasteExplicitDimensionId[] {
  const keys = new Set<string>();
  for (const k of Object.keys(body)) {
    const dim = BODY_KEY_TO_DIMENSION[k];
    if (dim && body[k] != null) keys.add(dim);
  }
  return arrayFromDimensionSet(keys);
}

export function mergeExplicitDimensionLists(
  previous: unknown,
  incoming: TasteExplicitDimensionId[]
): TasteExplicitDimensionId[] {
  const prev =
    Array.isArray(previous) && previous.every((x) => typeof x === "string")
      ? (previous as string[]).filter((x): x is TasteExplicitDimensionId =>
          (TASTE_EXPLICIT_DIMENSION_IDS as readonly string[]).includes(x)
        )
      : [];
  const merged = [...prev, ...incoming];
  return merged.filter((x, i) => merged.indexOf(x) === i);
}

export function getExplicitDimensions(parameters: unknown): TasteExplicitDimensionId[] {
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) return [];
  const raw = (parameters as Record<string, unknown>).explicit_dimensions;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (x): x is TasteExplicitDimensionId =>
      typeof x === "string" && (TASTE_EXPLICIT_DIMENSION_IDS as readonly string[]).includes(x)
  );
}

export function isDimensionExplicit(parameters: unknown, dim: TasteExplicitDimensionId): boolean {
  return getExplicitDimensions(parameters).includes(dim);
}

/** Legacy rows: source explicit_pref but no explicit_dimensions → treat as all dimensions locked. */
export function isLegacyFullExplicitPref(source: string | null | undefined, parameters: unknown): boolean {
  if (source !== "explicit_pref") return false;
  return getExplicitDimensions(parameters).length === 0;
}

/** Merge `parameters` JSON while appending new explicit dimension pins from a PATCH body. */
export function mergeParametersWithExplicitDimensions(
  existingParameters: unknown,
  incomingDims: TasteExplicitDimensionId[]
): Record<string, unknown> {
  const base =
    existingParameters && typeof existingParameters === "object" && !Array.isArray(existingParameters)
      ? { ...(existingParameters as Record<string, unknown>) }
      : {};
  base.explicit_dimensions = mergeExplicitDimensionLists(base.explicit_dimensions, incomingDims);
  return base;
}
