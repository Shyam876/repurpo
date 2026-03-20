import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { mapCreatorTasteModelToContract } from "@/lib/thumbnail/serialize/mapCreatorTasteModelToContract";

export async function GET(_req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!tm) {
    return NextResponse.json({ error: "Taste model not found" }, { status: 404 });
  }

  return NextResponse.json({ tasteModel: mapCreatorTasteModelToContract(tm) }, { status: 200 });
}

