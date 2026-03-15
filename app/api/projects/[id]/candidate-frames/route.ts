import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

type CandidateFrameMeta = {
  timeSeconds: number;
  sharpnessScore?: number;
};

// GET /api/projects/[id]/candidate-frames — list candidate frames (timeSeconds + sharpnessScore). imageUrl points to on-demand preview.
export async function GET(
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

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const raw = project.candidateFrames;
  const frames = Array.isArray(raw) ? (raw as CandidateFrameMeta[]) : [];
  const status = project.candidateFramesStatus ?? null;
  const error = project.candidateFramesError ?? null;
  const progress = project.candidateFramesProgress ?? null;
  const step = project.candidateFramesStep ?? null;

  const baseUrl = req.nextUrl.origin;
  const withUrls = frames.map((f) => ({
    timeSeconds: f.timeSeconds,
    sharpnessScore: f.sharpnessScore,
    imageUrl: `${baseUrl}/api/projects/${params.id}/candidate-frames/preview?timeSeconds=${encodeURIComponent(String(f.timeSeconds))}`,
  }));

  return NextResponse.json({
    frames: withUrls,
    status,
    error,
    progress,
    step,
  });
}
