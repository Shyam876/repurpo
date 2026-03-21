import { NextRequest, NextResponse } from "next/server";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { s3 } from "@/lib/storage";
import { jobsQueue, JOB_NAME_PREPARE_FRAMES } from "@/lib/queue";
import { startArtifactPipelineForProject } from "@/lib/artifact-pipeline/start";

export const runtime = "nodejs";

const BUCKET = process.env.S3_BUCKET;

// POST /api/projects/[id]/upload-complete
// Body: { storageKey: string }
// Call this after the client has successfully PUT the file to the presigned URL.
// Verifies the object exists in S3, then sets project.sourceStorageKey so jobs can run.
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { storageKey } = body as { storageKey?: string };
  if (!storageKey || typeof storageKey !== "string") {
    return NextResponse.json(
      { error: "storageKey is required" },
      { status: 400 }
    );
  }

  // Ensure the key belongs to this project (we only ever issue keys like {projectId}/upload/...)
  const projectId = params.id;
  if (!storageKey.startsWith(`${projectId}/upload/`)) {
    return NextResponse.json(
      { error: "storageKey does not belong to this project" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (project.sourceStorageKey) {
    return NextResponse.json(
      { error: "This project already has a video. One video per project." },
      { status: 409 }
    );
  }

  if (!BUCKET) {
    return NextResponse.json(
      { error: "S3 is not configured" },
      { status: 500 }
    );
  }

  // Verify the object exists in S3 before marking the project as having a source.
  // This ensures the worker never tries to download before the upload has finished.
  try {
    await s3.send(
      new HeadObjectCommand({
        Bucket: BUCKET,
        Key: storageKey,
      })
    );
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "name" in err ? (err as { name: string }).name : "";
    const status = err && typeof err === "object" && "$metadata" in err ? (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode : 0;
    if (status === 404 || code === "NotFound") {
      return NextResponse.json(
        { error: "Upload not found in storage. Wait for the upload to finish and try again." },
        { status: 400 }
      );
    }
    console.error("S3 HeadObject error", err);
    return NextResponse.json(
      { error: "Failed to verify upload (check S3 connection)" },
      { status: 502 }
    );
  }

  const queueEnabled = Boolean(jobsQueue);

  await prisma.project.update({
    where: { id: project.id },
    data: {
      sourceType: "upload",
      sourceStorageKey: storageKey,
      candidateFramesStatus: queueEnabled ? "pending" : "failed",
      candidateFramesError: queueEnabled
        ? null
        : "Job queue not configured. Frames cannot be prepared.",
      candidateFramesProgress: queueEnabled ? 0 : null,
      candidateFramesStep: queueEnabled ? "Starting…" : null,
    },
  });

  let artifactResult: Awaited<ReturnType<typeof startArtifactPipelineForProject>> | null = null;
  const artifactWarnings: string[] = [];

  if (jobsQueue) {
    jobsQueue
      .add(JOB_NAME_PREPARE_FRAMES, { projectId: project.id })
      .catch((e) => console.error("Failed to enqueue prepareFrames:", e));

    try {
      artifactResult = await startArtifactPipelineForProject(project.id);
      artifactWarnings.push(...(artifactResult.warnings ?? []));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Failed to start artifact pipeline:", e);
      artifactWarnings.push(`Artifact pipeline start error: ${msg}`);
    }
  } else {
    artifactWarnings.push(
      "Job queue is not configured (REDIS_URL). Candidate frames and the Tier A+B artifact pipeline will not run until Redis is configured."
    );
  }

  return NextResponse.json(
    {
      ok: true,
      sourceStorageKey: storageKey,
      queueConfigured: queueEnabled,
      artifactPipeline: artifactResult
        ? {
            started: artifactResult.started,
            pipelineRunId: artifactResult.pipelineRunId ?? null,
            rootJobId: artifactResult.rootJobId ?? null,
            firstStepJobId: artifactResult.firstStepJobId ?? null,
            warnings: artifactResult.warnings,
          }
        : null,
      warnings: artifactWarnings,
    },
    { status: 200 }
  );
}
