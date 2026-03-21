import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { logThumbnailObs } from "@/lib/observability/thumbnail-events";
import { mapCreatorTasteModelToContract } from "@/lib/thumbnail/serialize/mapCreatorTasteModelToContract";
import { resetTasteModelToChannelBaseline } from "@/lib/thumbnail/taste/resetTasteModelToChannelBaseline";

/**
 * POST /api/v1/creator/taste-model/reset
 * Clears selection-based learning history and restores taste from stored channel scrape analyses.
 */
export async function POST() {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await resetTasteModelToChannelBaseline(userId);

  logThumbnailObs("taste_model_reset", { userId });

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!tm) {
    return NextResponse.json({ ok: true, tasteModel: null }, { status: 200 });
  }

  return NextResponse.json({ ok: true, tasteModel: mapCreatorTasteModelToContract(tm) }, { status: 200 });
}
