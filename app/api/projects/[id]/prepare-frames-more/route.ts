import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, JOB_NAME_PREPARE_FRAMES } from "@/lib/queue";

export const runtime = "nodejs";

// POST /api/projects/[id]/prepare-frames-more — enqueue append of more candidate frames
export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!project.sourceStorageKey) {
    return NextResponse.json(
      { error: "Project has no video. Upload a video first." },
      { status: 400 }
    );
  }

  if (project.candidateFramesStatus === "pending") {
    return NextResponse.json(
      {
        error:
          "Frames are still being prepared. Try again in a moment.",
      },
      { status: 409 }
    );
  }

  if (!jobsQueue) {
    return NextResponse.json(
      { error: "Job queue is not configured." },
      { status: 503 }
    );
  }

  await prisma.project.update({
    where: { id: project.id },
    data: {
      candidateFramesStatus: "pending",
      candidateFramesError: null,
      candidateFramesProgress: 0,
      candidateFramesStep: "Starting…",
    },
  });

  await jobsQueue.add(JOB_NAME_PREPARE_FRAMES, {
    projectId: project.id,
    append: true,
  });

  return NextResponse.json({ ok: true }, { status: 200 });
}
