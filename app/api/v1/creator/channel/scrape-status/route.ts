import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

/**
 * GET /api/v1/creator/channel/scrape-status
 */
export async function GET() {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const connection = await prisma.creatorYoutubeConnection.findUnique({
    where: { userId },
    select: {
      id: true,
      youtubeChannelId: true,
      tokenStatus: true,
      lastScrapedAt: true,
      connectedAt: true,
    },
  });

  const latestJob = await prisma.channelScrapeJob.findFirst({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      progress: true,
      estimatedSecondsRemaining: true,
      error: true,
      forceRefresh: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json(
    {
      connection,
      latest_job: latestJob,
    },
    { status: 200 }
  );
}
