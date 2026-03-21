/** Ordered Tier A+B steps after video upload. */
export const ARTIFACT_PIPELINE_STEPS = [
  "ingest",
  "transcript",
  "analysis",
  "captions",
  "copy",
] as const;

export type ArtifactPipelineStep = (typeof ARTIFACT_PIPELINE_STEPS)[number];

export function isArtifactPipelineStep(s: string): s is ArtifactPipelineStep {
  return (ARTIFACT_PIPELINE_STEPS as readonly string[]).includes(s);
}

/** Default Tier A+B config for post-upload pipeline. */
export const DEFAULT_ARTIFACT_JOB_CONFIG = {
  platforms: ["youtube"] as string[],
  outputTypes: ["copy", "captions"] as string[],
};
