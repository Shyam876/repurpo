import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { jobsQueue, JOB_NAME_CHANNEL_SCRAPE } from "@/lib/queue";

export const runtime = "nodejs";

/**
 * GET /api/v1/creator/channel/connect/callback
 *
 * Called by Google OAuth redirect after the user consents to youtube.readonly.
 * Finalizes and stores YouTube connection metadata for the authenticated app user.
 */
export async function GET(_req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  console.log("[api/v1/creator/channel/connect/callback] session userId:", userId);

  // Pull the latest Google OAuth account tokens from Prisma.
  const googleAccount = await prisma.account.findFirst({
    where: {
      userId,
      provider: "google",
      // Some OAuth responses can omit access_token or refresh_token depending on the granted scopes.
      OR: [{ access_token: { not: null } }, { refresh_token: { not: null } }],
    },
    orderBy: { id: "desc" },
    select: {
      access_token: true,
      refresh_token: true,
      expires_at: true,
      scope: true,
    },
  });

  const accessToken = googleAccount?.access_token ?? null;
  const refreshToken = googleAccount?.refresh_token ?? null;

  if (!googleAccount || (!accessToken && !refreshToken)) {
    return NextResponse.json(
      {
        error: "Google OAuth tokens not found. Please try connecting again.",
        debug: {
          hasAccountRow: Boolean(googleAccount),
          hasAccessToken: Boolean(accessToken),
          hasRefreshToken: Boolean(refreshToken),
        },
      },
      { status: 400 }
    );
  }

  const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly";
  const hasYoutubeScope =
    typeof googleAccount.scope === "string"
      ? googleAccount.scope.toLowerCase().includes(youtubeScope.toLowerCase())
      : false;

  const tokenStatus =
    !hasYoutubeScope
      ? ("needs_reauth" as const)
      : refreshToken != null && refreshToken !== ""
        ? ("valid" as const)
        : ("missing_refresh" as const);

  console.log("[api/v1/creator/channel/connect/callback] tokens present:", {
    hasAccessToken: Boolean(accessToken),
    hasRefreshToken: Boolean(refreshToken),
    hasYoutubeScope,
    tokenStatus,
  });

  const connection = await prisma.creatorYoutubeConnection.upsert({
    where: { userId },
    create: {
      userId,
      accessToken,
      refreshToken,
      tokenExpiresAt: googleAccount.expires_at ? Number(googleAccount.expires_at) : null,
      scope: googleAccount.scope ?? null,
      tokenStatus,
      connectedAt: new Date(),
    },
    update: {
      accessToken,
      refreshToken,
      tokenExpiresAt: googleAccount.expires_at ? Number(googleAccount.expires_at) : null,
      scope: googleAccount.scope ?? null,
      tokenStatus,
      updatedAt: new Date(),
    },
    select: { id: true },
  });

  // Enqueue background channel scrape job (Phase 1.2 stub for now).
  const channelScrapeJob = await prisma.channelScrapeJob.create({
    data: {
      userId,
      connectionId: connection.id,
      youtubeChannelId: null,
      status: "queued",
      progress: 0,
    },
  });

  try {
    if (!jobsQueue) {
      await prisma.channelScrapeJob.update({
        where: { id: channelScrapeJob.id },
        data: { status: "failed", error: "Job queue disabled (REDIS_URL missing in web process)" },
      });
      return NextResponse.redirect(
        `/dashboard?youtubeConnected=${tokenStatus === "valid" ? 1 : 0}&youtubeTokenStatus=${encodeURIComponent(
          tokenStatus
        )}&queueMissing=1`
      );
    }

    await jobsQueue.add(
      JOB_NAME_CHANNEL_SCRAPE,
      { channelScrapeJobId: channelScrapeJob.id },
      { jobId: channelScrapeJob.id }
    );
  } catch (err) {
    // If enqueue fails, we don't want to block user connection; we just keep the scrape job row with error.
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJob.id },
      data: { status: "failed", error: err instanceof Error ? err.message : String(err) },
    });
  }

  // Redirect to dashboard with explicit result so it's visible during testing.
  const redirectUrl = `/dashboard?youtubeConnected=${tokenStatus === "valid" ? 1 : 0}&youtubeTokenStatus=${encodeURIComponent(
    tokenStatus
  )}`;

  return NextResponse.redirect(redirectUrl);
}

