import { CreatorYoutubeTokenStatus } from "@prisma/client";
import { NextResponse } from "next/server";

import { createAndEnqueueChannelScrapeJob } from "@/lib/channel-scrape/enqueue-channel-scrape";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * POST /api/v1/creator/channel/rescrape
 * Manual rescrape — at most once per week (API guard; worker also enforces quota).
 */
export async function POST() {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const connection = await prisma.creatorYoutubeConnection.findUnique({
    where: { userId },
    select: { id: true, tokenStatus: true, lastScrapedAt: true },
  });

  if (!connection) {
    return NextResponse.json({ error: "No YouTube connection. Use POST /api/v1/creator/channel/connect first." }, { status: 400 });
  }

  if (connection.tokenStatus !== CreatorYoutubeTokenStatus.valid) {
    return NextResponse.json(
      { error: "YouTube tokens invalid or expired; reconnect your channel." },
      { status: 403 }
    );
  }

  if (
    connection.lastScrapedAt &&
    Date.now() - connection.lastScrapedAt.getTime() < ONE_WEEK_MS
  ) {
    const retryAfterMs = ONE_WEEK_MS - (Date.now() - connection.lastScrapedAt.getTime());
    return NextResponse.json(
      {
        error: "Rescrape allowed at most once per week",
        retry_after_seconds: Math.ceil(retryAfterMs / 1000),
      },
      { status: 429 }
    );
  }

  const result = await createAndEnqueueChannelScrapeJob({
    userId,
    connectionId: connection.id,
    skipIfActiveJob: true,
    forceRefresh: false,
  });

  if (result.skippedReason === "active_job") {
    return NextResponse.json(
      { error: "A channel scrape job is already queued or running" },
      { status: 409 }
    );
  }

  if (result.queueMissing || !result.createdJobId) {
    return NextResponse.json(
      {
        error: result.enqueueError ?? "Job queue unavailable (REDIS_URL)",
        queueMissing: result.queueMissing,
      },
      { status: 503 }
    );
  }

  return NextResponse.json({ job_id: result.createdJobId }, { status: 201 });
}
