import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

/**
 * GET /api/v1/creator/taste-model/history
 * Selection-linked taste updates for debugging / internal tools.
 */
export async function GET(req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const limitRaw = req.nextUrl.searchParams.get("limit");
  const limit = Math.min(100, Math.max(1, limitRaw ? parseInt(limitRaw, 10) || 50 : 50));

  const rows = await prisma.creatorTasteModelUpdateHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      source: true,
      reason: true,
      beforeParams: true,
      afterParams: true,
      observed: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ history: rows }, { status: 200 });
}
