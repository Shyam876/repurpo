import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

export async function POST(req: NextRequest) {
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

  const { briefId } = body as { briefId?: unknown };
  if (!briefId || typeof briefId !== "string") {
    return NextResponse.json({ error: "briefId is required" }, { status: 400 });
  }

  const brief = await prisma.thumbnailBrief.findFirst({
    where: { id: briefId, userId },
    select: { id: true, archetype: true },
  });

  if (!brief) return NextResponse.json({ error: "Brief not found" }, { status: 404 });

  await prisma.thumbnailSelectionAbandonmentEvent.create({
    data: {
      userId,
      briefId: brief.id,
      archetype: brief.archetype,
      source: "selection_screen_abandonment",
    },
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}

