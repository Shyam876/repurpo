import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getDownloadUrl } from "@/lib/storage";

const VARIANT_ORDER = ["safe", "bold", "curiosity_gap", "minimal"] as const;

export async function GET(
  _req: NextRequest,
  { params }: { params: { job_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const jobId = params.job_id;

  const job = await prisma.thumbnailGenerationJob.findFirst({
    where: { id: jobId, userId },
    select: {
      id: true,
      status: true,
      progress: true,
      estimatedSecondsRemaining: true,
      error: true,
      briefId: true,
      variantIds: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (job.status !== "complete" || !job.briefId) {
    return NextResponse.json({
      id: job.id,
      status: job.status,
      progress: job.progress ?? 0,
      estimatedSecondsRemaining: job.estimatedSecondsRemaining ?? null,
      error: job.error ?? null,
    });
  }

  const brief = await prisma.thumbnailBrief.findUnique({
    where: { id: job.briefId },
    select: {
      id: true,
      headlineText: true,
      subText: true,
      archetype: true,
      emotionTarget: true,
    },
  });

  if (!brief) {
    // Deterministic fallback: if status claims complete but brief missing, treat as failed.
    return NextResponse.json({
      id: job.id,
      status: "failed",
      progress: 100,
      estimatedSecondsRemaining: null,
      error: "Brief missing for completed thumbnail job",
      variants: [],
    });
  }

  const variantsFromDb = await prisma.thumbnailVariant.findMany({
    where: {
      briefId: brief.id,
    },
    select: {
      id: true,
      variantType: true,
      imageStorageKey: true,
      imageContrastRatio: true,
      headlineTextOverride: true,
      subTextOverride: true,
    },
  });

  const variantsFiltered = job.variantIds?.length
    ? variantsFromDb.filter((v) => job.variantIds.includes(v.id))
    : variantsFromDb;

  const variantsInOrder = job.variantIds?.length
    ? variantsFiltered.sort((a, b) => job.variantIds.indexOf(a.id) - job.variantIds.indexOf(b.id))
    : variantsFiltered.sort((a, b) => {
        const ia = VARIANT_ORDER.indexOf(a.variantType as any);
        const ib = VARIANT_ORDER.indexOf(b.variantType as any);
        return ia - ib;
      });

  const variants = await Promise.all(
    variantsInOrder.map(async (v) => {
      let imageUrl: string | undefined;
      if (v.imageStorageKey) {
        try {
          imageUrl = await getDownloadUrl({ key: v.imageStorageKey, expiresInSeconds: 60 * 60 });
        } catch {
          imageUrl = undefined;
        }
      }
      return {
        id: v.id,
        variantType: v.variantType,
        imageUrl,
        imageContrastRatio: v.imageContrastRatio ?? null,
        headlineText: v.headlineTextOverride ?? brief.headlineText,
        subText: v.subTextOverride ?? brief.subText,
      };
    })
  );

  return NextResponse.json({
    id: job.id,
    status: job.status,
    progress: job.progress ?? 100,
    estimatedSecondsRemaining: job.estimatedSecondsRemaining ?? null,
    error: job.error ?? null,
    variants,
  });
}

