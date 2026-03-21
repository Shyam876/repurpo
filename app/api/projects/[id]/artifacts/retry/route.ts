import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { enqueueArtifactPipelineRetry } from "@/lib/artifact-pipeline/retry";

export const runtime = "nodejs";

/** POST /api/projects/[id]/artifacts/retry — re-enqueue first incomplete artifact step (recovery). */
export async function POST(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const result = await enqueueArtifactPipelineRetry(project.id);
  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.message ?? "Retry failed" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, stepJobId: result.stepJobId });
}
