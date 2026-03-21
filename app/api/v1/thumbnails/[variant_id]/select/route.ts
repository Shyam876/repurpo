import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import type { ThumbnailVariantType } from "@/lib/thumbnail/contracts/ThumbnailBrief";
import { logThumbnailObs } from "@/lib/observability/thumbnail-events";
import { applySelectionToTasteModel, type TasteModelSelectionSource } from "@/lib/thumbnail/learning/applySelectionToTasteModel";
import { mapCreatorTasteModelToContract } from "@/lib/thumbnail/serialize/mapCreatorTasteModelToContract";

const ALLOWED_SOURCES: TasteModelSelectionSource[] = ["user_selection", "explicit_pref"];

export async function POST(
  req: NextRequest,
  { params }: { params: { variant_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const sourceRaw = (body as { source?: unknown }).source;
  const source = ALLOWED_SOURCES.includes(sourceRaw as TasteModelSelectionSource)
    ? (sourceRaw as TasteModelSelectionSource)
    : "user_selection";

  const variantId = params.variant_id;
  if (!variantId) return NextResponse.json({ error: "variant_id required" }, { status: 400 });

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: variantId, userId },
    select: { id: true, variantType: true, briefId: true, userId: true },
  });

  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  // Log selection event (for lock streaks + auditing).
  const selectionEvent = await prisma.thumbnailSelectionEvent.create({
    data: {
      userId,
      briefId: variant.briefId,
      variantId: variant.id,
      selectedVariantType: variant.variantType as ThumbnailVariantType,
      source,
    },
  });

  // Await learning for a consistent response; doc "async" = taste work is not on the UI critical path.
  await applySelectionToTasteModel({
    userId,
    briefId: selectionEvent.briefId,
    variantId: selectionEvent.variantId,
    selectedVariantType: selectionEvent.selectedVariantType,
    source,
  });

  logThumbnailObs("variant_selected", {
    userId,
    variantId: selectionEvent.variantId,
    briefId: selectionEvent.briefId,
    variantType: String(selectionEvent.selectedVariantType),
  });

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!tm) {
    return NextResponse.json({ error: "Taste model missing after selection update" }, { status: 500 });
  }

  return NextResponse.json({ tasteModel: mapCreatorTasteModelToContract(tm) }, { status: 200 });
}

