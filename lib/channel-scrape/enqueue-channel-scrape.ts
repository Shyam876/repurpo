import { ChannelScrapeJobStatus, CreatorYoutubeTokenStatus } from "@prisma/client";

import { prisma } from "@/lib/db";
import { JOB_NAME_CHANNEL_SCRAPE, jobsQueue } from "@/lib/queue";

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type EnqueueChannelScrapeResult = {
  /** Created DB row id, or null if skipped / failed before create */
  createdJobId: string | null;
  queueMissing: boolean;
  enqueueError: string | null;
  skippedReason?: "active_job" | "invalid_token";
};

async function hasActiveChannelScrapeJob(userId: string): Promise<boolean> {
  const active = await prisma.channelScrapeJob.findFirst({
    where: {
      userId,
      status: { in: [ChannelScrapeJobStatus.queued, ChannelScrapeJobStatus.scraping] },
    },
    select: { id: true },
  });
  return active != null;
}

/**
 * Create a ChannelScrapeJob row and enqueue BullMQ `channelScrape` (worker runs Track A scrape).
 * Centralizes Redis failure handling so auth + API routes stay consistent.
 */
export async function createAndEnqueueChannelScrapeJob(options: {
  userId: string;
  connectionId: string;
  /** When true, do nothing if another job is already queued or scraping for this user. */
  skipIfActiveJob: boolean;
  /** Explicit reconnect: worker bypasses weekly quota (still deduped by active job). */
  forceRefresh?: boolean;
}): Promise<EnqueueChannelScrapeResult> {
  if (options.skipIfActiveJob && (await hasActiveChannelScrapeJob(options.userId))) {
    console.log("[channel-scrape] skip create: active queued/scraping job exists for user");
    return {
      createdJobId: null,
      queueMissing: false,
      enqueueError: null,
      skippedReason: "active_job",
    };
  }

  const channelScrapeJob = await prisma.channelScrapeJob.create({
    data: {
      userId: options.userId,
      connectionId: options.connectionId,
      youtubeChannelId: null,
      forceRefresh: options.forceRefresh === true,
      status: ChannelScrapeJobStatus.queued,
      progress: 0,
    },
  });

  if (!jobsQueue) {
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJob.id },
      data: {
        status: ChannelScrapeJobStatus.failed,
        error: "Job queue disabled (REDIS_URL missing)",
        completedAt: new Date(),
      },
    });
    return {
      createdJobId: channelScrapeJob.id,
      queueMissing: true,
      enqueueError: null,
    };
  }

  try {
    await jobsQueue.add(
      JOB_NAME_CHANNEL_SCRAPE,
      { channelScrapeJobId: channelScrapeJob.id },
      { jobId: channelScrapeJob.id }
    );
    return { createdJobId: channelScrapeJob.id, queueMissing: false, enqueueError: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJob.id },
      data: {
        status: ChannelScrapeJobStatus.failed,
        error: message.slice(0, 500),
        completedAt: new Date(),
      },
    });
    return { createdJobId: channelScrapeJob.id, queueMissing: false, enqueueError: message };
  }
}

/**
 * After Google OAuth sign-in: enqueue at most one scrape per weekly window, only with valid tokens,
 * and never duplicate active jobs.
 */
export async function enqueueChannelScrapeAfterGoogleSignIn(options: {
  userId: string;
  connectionId: string;
}): Promise<void> {
  const conn = await prisma.creatorYoutubeConnection.findUnique({
    where: { id: options.connectionId },
    select: { tokenStatus: true, lastScrapedAt: true },
  });

  if (!conn || conn.tokenStatus !== CreatorYoutubeTokenStatus.valid) {
    console.log("[channel-scrape] sign-in: skip (connection missing or token not valid)");
    return;
  }

  if (
    conn.lastScrapedAt &&
    Date.now() - conn.lastScrapedAt.getTime() < ONE_WEEK_MS
  ) {
    console.log("[channel-scrape] sign-in: skip (scraped within last 7 days)");
    return;
  }

  const result = await createAndEnqueueChannelScrapeJob({
    userId: options.userId,
    connectionId: options.connectionId,
    skipIfActiveJob: true,
    forceRefresh: false,
  });

  if (result.queueMissing) {
    console.warn("[channel-scrape] sign-in: queue missing; scrape job row marked failed");
  }
  if (result.enqueueError) {
    console.warn("[channel-scrape] sign-in: enqueue failed:", result.enqueueError);
  }
}

/**
 * Explicit connect / reconnect (e.g. dashboard): enqueue scrape if tokens valid.
 * Weekly quota is still enforced inside the worker (`channel-scrape` stage).
 */
export async function enqueueChannelScrapeAfterExplicitConnect(options: {
  userId: string;
  connectionId: string;
}): Promise<EnqueueChannelScrapeResult> {
  const conn = await prisma.creatorYoutubeConnection.findUnique({
    where: { id: options.connectionId },
    select: { tokenStatus: true },
  });

  if (!conn || conn.tokenStatus !== CreatorYoutubeTokenStatus.valid) {
    return {
      createdJobId: null,
      queueMissing: false,
      enqueueError: null,
      skippedReason: "invalid_token",
    };
  }

  return createAndEnqueueChannelScrapeJob({
    userId: options.userId,
    connectionId: options.connectionId,
    skipIfActiveJob: true,
    forceRefresh: true,
  });
}
