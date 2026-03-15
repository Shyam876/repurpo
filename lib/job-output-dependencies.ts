/**
 * Output type dependencies for job config.
 * When an output type is selected, its dependencies are auto-selected.
 * Used by JobConfigForm to show "Requires: ..." and to auto-check dependencies.
 */

export const OUTPUT_TYPE_IDS = [
  "transcript",
  "copy",
  "captions",
  "clips",
  "thumbnails",
  "posters",
  "edit_suggestions",
] as const;

export type OutputTypeId = (typeof OUTPUT_TYPE_IDS)[number];

/** Dependencies: output type -> list of output types that must also be selected. */
export const OUTPUT_DEPENDENCIES: Record<string, OutputTypeId[]> = {
  thumbnails: ["copy"],
  posters: ["copy"],
  clips: ["copy"],
  captions: ["transcript"],
  copy: ["transcript"],
};

/** Human-readable labels for dependency display (e.g. "Titles & descriptions"). */
export const OUTPUT_LABELS: Record<string, string> = {
  transcript: "Transcript",
  copy: "Titles & descriptions",
  captions: "Captions (SRT)",
  clips: "Short clips",
  thumbnails: "Thumbnails",
  posters: "Posters",
  edit_suggestions: "Edit suggestions (coming soon)",
};

export function getDependencies(outputType: string): OutputTypeId[] {
  return OUTPUT_DEPENDENCIES[outputType] ?? [];
}

export function getDependencyLabels(outputType: string): string[] {
  return (OUTPUT_DEPENDENCIES[outputType] ?? []).map(
    (id) => OUTPUT_LABELS[id] ?? id
  );
}
