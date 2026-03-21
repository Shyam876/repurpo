import { prisma } from "../db";

/**
 * JobOutputs for the artifact pipeline are stored on the root job only.
 * Child step jobs reference the root via artifactRootJobId.
 */
export async function getArtifactOutputJobId(jobId: string): Promise<string> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    select: { artifactRootJobId: true },
  });
  if (!job) throw new Error(`Job not found: ${jobId}`);
  return job.artifactRootJobId ?? jobId;
}

/** Config (platforms, outputTypes) lives on the root artifact job. */
export async function getArtifactRootJobIdForConfig(jobId: string): Promise<string> {
  return getArtifactOutputJobId(jobId);
}
