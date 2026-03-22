/**
 * Phase 1 (Track A): channel scrape -> reference thumbnails -> vision style analysis.
 *
 * This stage:
 * - enforces one scrape per creator per week
 * - downloads up to 20 video thumbnails into S3 (reference thumbnails)
 * - runs Claude/OpenAI vision with strict JSON + Zod validation
 * - caches vision results keyed by `analysisSchemaVersion`
 */
import path from "path";
import os from "os";
import { mkdtemp, readFile, rm } from "fs/promises";

import { ChannelScrapeJobStatus, CreatorYoutubeTokenStatus, type CreatorYoutubeConnection } from "@prisma/client";

import { prisma } from "../../lib/db";
import { downloadToFile, uploadBuffer } from "../../lib/storage";
import { analyzeCreatorThumbnailStyleFromImageBase64 } from "../../lib/thumbnail/analyze/analyze-creator-thumbnail-style";
import { CREATOR_THUMBNAIL_STYLE_ANALYSIS_SCHEMA_VERSION } from "../../lib/thumbnail/contracts/CreatorThumbnailStyleAnalysis";
import { logThumbnailObs } from "../../lib/observability/thumbnail-events";
import { aggregateCreatorTasteModelFromChannelScrape } from "../../lib/thumbnail/aggregate/aggregate-creator-taste-model-from-channel-scrape";
import type { ThumbnailArchetype, ThumbnailEmotionTarget } from "../../lib/thumbnail/contracts/ThumbnailBrief";

function safeNow() {
  return new Date();
}

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_THUMBNAILS_PER_SCRAPE = 20;
const VISION_ANALYSIS_CONCURRENCY = 3;

function getThumbnailStorageKey(options: { userId: string; videoId: string; extension: ".jpg" | ".png" }): string {
  return `creator/${options.userId}/reference_thumbs/${options.videoId}${options.extension}`;
}

function getThumbnailMimeTypeFromKey(storageKey: string): "image/jpeg" | "image/png" {
  return storageKey.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
}

async function youTubeFetchJson<T>(options: {
  url: string;
  accessToken: string;
}): Promise<T> {
  const maxAttempts = 4;
  const baseDelayMs = 1500;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(options.url, {
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const retriable =
          res.status === 429 || res.status === 403 || res.status >= 500;
        if (retriable && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt - 1)));
          continue;
        }
        throw new Error(`YouTube API error (${res.status}): ${body.slice(0, 250)}`);
      }

      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt - 1)));
        continue;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("YouTube API fetch failed");
}

async function refreshYouTubeAccessToken(connection: CreatorYoutubeConnection): Promise<string> {
  const refreshToken = connection.refreshToken;
  if (!refreshToken) {
    throw new Error("Missing refresh token; cannot refresh YouTube access token");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are required to refresh YouTube tokens");
  }

  const params = new URLSearchParams();
  params.set("client_id", clientId);
  params.set("client_secret", clientSecret);
  params.set("refresh_token", refreshToken);
  params.set("grant_type", "refresh_token");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`Google token refresh failed (${res.status}): ${raw.slice(0, 250)}`);
  }

  const json = JSON.parse(raw) as {
    access_token?: string;
    expires_in?: number | string;
    scope?: string;
    token_type?: string;
  };

  if (!json.access_token) throw new Error("Google token refresh returned no access_token");

  const expiresInRaw = json.expires_in != null ? Number(json.expires_in) : NaN;
  // Google typically returns `expires_in` in seconds, but if we ever receive ms-like values,
  // convert to seconds to keep `tokenExpiresAt` within INT4 bounds.
  const expiresInSeconds =
    Number.isFinite(expiresInRaw) && expiresInRaw > 10_000_000_000
      ? Math.floor(expiresInRaw / 1000)
      : expiresInRaw;
  // Prisma column `tokenExpiresAt` is Int (32-bit). Store Unix timestamp in seconds to avoid INT4 overflow.
  const tokenExpiresAt =
    Number.isFinite(expiresInSeconds) ? Math.floor(safeNow().getTime() / 1000 + expiresInSeconds) : null;

  console.log("[channelScrape] token refresh expires_in:", {
    expiresInRaw,
    expiresInSeconds,
    tokenExpiresAt,
  });

  await prisma.creatorYoutubeConnection.update({
    where: { id: connection.id },
    data: {
      accessToken: json.access_token,
      tokenExpiresAt,
      tokenStatus: CreatorYoutubeTokenStatus.valid,
      updatedAt: safeNow(),
    },
  });

  return json.access_token;
}

async function getValidYouTubeAccessToken(connection: CreatorYoutubeConnection): Promise<string> {
  if (connection.tokenStatus !== CreatorYoutubeTokenStatus.valid) {
    throw new Error(`YouTube connection not valid: ${connection.tokenStatus}`);
  }

  const accessToken = connection.accessToken;
  const tokenExpiresAtSeconds = connection.tokenExpiresAt;

  const nowMs = safeNow().getTime();
  const needsRefresh =
    !accessToken ||
    tokenExpiresAtSeconds == null ||
    Number.isFinite(tokenExpiresAtSeconds) === false ||
    tokenExpiresAtSeconds * 1000 <= nowMs + 60_000; // refresh with a 1 minute buffer

  return needsRefresh ? await refreshYouTubeAccessToken(connection) : accessToken!;
}

async function getYouTubeChannelId(accessToken: string): Promise<string> {
  const data = await youTubeFetchJson<{ items?: Array<{ id?: string }> }>({
    url: "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true",
    accessToken,
  });

  const id = data.items?.[0]?.id;
  if (!id) throw new Error("Could not resolve youtubeChannelId for authenticated user");
  return id;
}

async function listRecentVideoThumbs(accessToken: string, channelId: string): Promise<
  Array<{
    videoId: string;
    thumbnailUrl: string | null;
    thumbnailSource: "maxres" | "high" | "missing";
    publishedAt: number | null;
  }>
> {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("channelId", channelId);
  url.searchParams.set("type", "video");
  url.searchParams.set("order", "date");
  url.searchParams.set("maxResults", String(MAX_THUMBNAILS_PER_SCRAPE));
  if (apiKey) url.searchParams.set("key", apiKey);

  const data = await youTubeFetchJson<{ items?: unknown[] }>({ url: url.toString(), accessToken });
  const items = (data.items ?? []) as Array<{
    id?: { videoId?: string };
    snippet?: {
      publishedAt?: string | null;
      thumbnails?: { maxres?: { url?: string }; high?: { url?: string } };
    };
  }>;

  return items.map((it) => {
    const videoId = it.id?.videoId;
    const maxres = it.snippet?.thumbnails?.maxres?.url ?? null;
    const high = it.snippet?.thumbnails?.high?.url ?? null;
    const thumbnailUrl = maxres ?? high;
    const thumbnailSource: "maxres" | "high" | "missing" = thumbnailUrl
      ? maxres
        ? "maxres"
        : "high"
      : "missing";
    const publishedAt = it.snippet?.publishedAt ? Date.parse(it.snippet.publishedAt) : null;
    if (!videoId) return { videoId: "unknown", thumbnailUrl, thumbnailSource, publishedAt };
    return { videoId, thumbnailUrl, thumbnailSource, publishedAt };
  });
}

async function downloadThumbnailToS3(options: {
  userId: string;
  videoId: string;
  thumbnailUrl: string;
  thumbnailSource: "maxres" | "high";
}): Promise<{ storageKey: string; hasCustomThumbnail: boolean }> {
  const res = await fetch(options.thumbnailUrl);
  if (!res.ok) throw new Error(`Thumbnail download failed (${res.status})`);

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  const extension: ".jpg" | ".png" = contentType.includes("png") ? ".png" : ".jpg";
  const storageKey = getThumbnailStorageKey({ userId: options.userId, videoId: options.videoId, extension });

  const arr = await res.arrayBuffer();
  const buf = Buffer.from(arr);

  await uploadBuffer({
    key: storageKey,
    body: buf,
    contentType: contentType || (extension === ".png" ? "image/png" : "image/jpeg"),
  });

  return { storageKey, hasCustomThumbnail: true };
}

export async function runChannelScrapeJobStage(channelScrapeJobId: string): Promise<void> {
  const job = await prisma.channelScrapeJob.findUnique({
    where: { id: channelScrapeJobId },
    include: { connection: true },
  });

  if (!job) throw new Error(`ChannelScrapeJob not found: ${channelScrapeJobId}`);
  if (!job.connectionId || !job.connection) {
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: {
        status: ChannelScrapeJobStatus.failed,
        error: "Missing creatorYoutubeConnection for channel scrape job",
        startedAt: safeNow(),
        completedAt: safeNow(),
        progress: 0,
      },
    });
    return;
  }

  // Weekly quota safety: one scrape per creator per week max (bypass when user explicitly reconnects).
  const lastScrapedAt = job.connection.lastScrapedAt;
  const bypassWeeklyQuota = job.forceRefresh === true;
  if (
    !bypassWeeklyQuota &&
    lastScrapedAt &&
    safeNow().getTime() - lastScrapedAt.getTime() < ONE_WEEK_MS
  ) {
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: {
        status: ChannelScrapeJobStatus.skipped,
        error: "Weekly quota: scrape already completed recently",
        startedAt: safeNow(),
        completedAt: safeNow(),
        progress: 0,
      },
    });
    return;
  }

  const analysisVersion = CREATOR_THUMBNAIL_STYLE_ANALYSIS_SCHEMA_VERSION;

  await prisma.channelScrapeJob.update({
    where: { id: channelScrapeJobId },
    data: {
      status: ChannelScrapeJobStatus.scraping,
      error: null,
      progress: 5,
      startedAt: safeNow(),
    },
  });

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-channel-scrape-"));

  try {
    // Resolve tokens + channel id.
    const accessToken = await getValidYouTubeAccessToken(job.connection);
    const channelId = job.youtubeChannelId ?? (await getYouTubeChannelId(accessToken));

    if (!job.youtubeChannelId) {
      await prisma.channelScrapeJob.update({
        where: { id: channelScrapeJobId },
        data: { youtubeChannelId: channelId },
      });
    }

    if (!job.connection.youtubeChannelId) {
      await prisma.creatorYoutubeConnection.update({
        where: { id: job.connection.id },
        data: { youtubeChannelId: channelId, updatedAt: safeNow() },
      });
    }

    // List up to 20 recent video thumbnails.
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: { progress: 15, estimatedSecondsRemaining: 240 },
    });

    const videos = await listRecentVideoThumbs(accessToken, channelId);
    const validVideos = videos
      .filter((v) => v.videoId !== "unknown")
      .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
      .slice(0, MAX_THUMBNAILS_PER_SCRAPE);

    // 1) Download/store reference thumbnails (cached by DB record).
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: { progress: 30 },
    });

    for (let i = 0; i < validVideos.length; i++) {
      const v = validVideos[i]!;

      const existingRef = await prisma.creatorReferenceThumbnail.findFirst({
        where: { userId: job.userId, videoId: v.videoId },
      });

      if (existingRef?.storageKey) {
        // Storage exists; skip redownload.
        continue;
      }

      if (!v.thumbnailUrl) {
        const nextData = {
          storageKey: null,
          thumbnailSource: "missing",
          hasCustomThumbnail: false,
          downloadedAt: safeNow(),
          analysisStatus: "skipped",
          analysisError: null,
          analysisSchemaVersion: null,
          analyzedAt: null,
        };
        if (existingRef) {
          await prisma.creatorReferenceThumbnail.update({ where: { id: existingRef.id }, data: nextData });
        } else {
          await prisma.creatorReferenceThumbnail.create({
            data: {
              userId: job.userId,
              videoId: v.videoId,
              ...nextData,
            },
          });
        }
      } else {
        try {
          const { storageKey } = await downloadThumbnailToS3({
            userId: job.userId,
            videoId: v.videoId,
            thumbnailUrl: v.thumbnailUrl,
            thumbnailSource: v.thumbnailSource === "maxres" ? "maxres" : "high",
          });

          const nextData = {
            storageKey,
            thumbnailSource: v.thumbnailSource,
            hasCustomThumbnail: true,
            downloadedAt: safeNow(),
            analysisStatus: null,
            analysisError: null,
            analysisSchemaVersion: null,
            analyzedAt: null,
          };
          if (existingRef) {
            await prisma.creatorReferenceThumbnail.update({ where: { id: existingRef.id }, data: nextData });
          } else {
            await prisma.creatorReferenceThumbnail.create({
              data: {
                userId: job.userId,
                videoId: v.videoId,
                ...nextData,
              },
            });
          }
        } catch (err) {
          // Continue even if a particular thumbnail download fails.
          const nextData = {
            storageKey: null,
            thumbnailSource: "missing",
            hasCustomThumbnail: false,
            downloadedAt: safeNow(),
            analysisStatus: "error",
            analysisError: err instanceof Error ? err.message : String(err),
            analysisSchemaVersion: null,
            analyzedAt: null,
          };
          if (existingRef) {
            await prisma.creatorReferenceThumbnail.update({ where: { id: existingRef.id }, data: nextData });
          } else {
            await prisma.creatorReferenceThumbnail.create({
              data: {
                userId: job.userId,
                videoId: v.videoId,
                ...nextData,
              },
            });
          }
        }
      }

      const progress = 30 + Math.round(((i + 1) / validVideos.length) * 25);
      await prisma.channelScrapeJob.update({
        where: { id: channelScrapeJobId },
        data: { progress },
      });
    }

    // 2) Vision analysis with strict JSON + Zod validation (cached by (userId, videoId, schemaVersion)).
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: { progress: 60 },
    });

    const scrapeVideoIds = validVideos.map((v) => v.videoId);
    const refThumbs = await prisma.creatorReferenceThumbnail.findMany({
      where: { userId: job.userId, videoId: { in: scrapeVideoIds } },
    });

    const toAnalyze = refThumbs
      .filter((rt) => rt.storageKey)
      .slice(0, MAX_THUMBNAILS_PER_SCRAPE);

    for (let start = 0; start < toAnalyze.length; start += VISION_ANALYSIS_CONCURRENCY) {
      const chunk = toAnalyze.slice(start, start + VISION_ANALYSIS_CONCURRENCY);

      await Promise.all(
        chunk.map(async (rt) => {
          const existingAnalysis = await prisma.creatorThumbnailStyleAnalysis.findFirst({
            where: { userId: job.userId, videoId: rt.videoId, analysisSchemaVersion: analysisVersion },
            select: { id: true, analyzedAt: true },
          });
          if (existingAnalysis) {
            await prisma.creatorReferenceThumbnail.updateMany({
              where: { userId: job.userId, videoId: rt.videoId },
              data: {
                analysisStatus: "complete",
                analysisSchemaVersion: analysisVersion,
                analyzedAt: existingAnalysis.analyzedAt ?? safeNow(),
                analysisError: null,
              },
            });
            return;
          }

          if (!rt.storageKey) return;

          const localPath = path.join(
            tempDir,
            `${rt.videoId}${rt.storageKey.endsWith(".png") ? ".png" : ".jpg"}`
          );

          try {
            await downloadToFile({ key: rt.storageKey, destinationPath: localPath });

            const buf = await readFile(localPath);
            const base64 = buf.toString("base64");
            const mimeType = getThumbnailMimeTypeFromKey(rt.storageKey);

            const analyzed = await analyzeCreatorThumbnailStyleFromImageBase64({
              imageBase64: base64,
              imageMimeType: mimeType,
            });

            await prisma.creatorThumbnailStyleAnalysis.create({
              data: {
                userId: job.userId,
                videoId: rt.videoId,
                analysisSchemaVersion: analysisVersion,
                archetype: analyzed.archetype,
                faceProminence: analyzed.face_prominence,
                textSizeRatio: analyzed.text_size_ratio,
                colourTemperature: analyzed.colour_temperature,
                contrastLevel: analyzed.contrast_level,
                fontWeight: analyzed.font_weight,
                emotion: analyzed.emotion,
                dominantColors: analyzed.dominant_colors,
                analyzedAt: safeNow(),
              },
            });

            await prisma.creatorReferenceThumbnail.updateMany({
              where: { userId: job.userId, videoId: rt.videoId },
              data: {
                analysisStatus: "complete",
                analysisSchemaVersion: analysisVersion,
                analyzedAt: safeNow(),
                analysisError: null,
              },
            });
          } catch (err) {
            await prisma.creatorReferenceThumbnail.updateMany({
              where: { userId: job.userId, videoId: rt.videoId },
              data: {
                analysisStatus: "error",
                analysisSchemaVersion: analysisVersion,
                analyzedAt: null,
                analysisError: err instanceof Error ? err.message : String(err),
              },
            });
          }
        })
      );

      const progress = 60 + Math.round(((start + chunk.length) / Math.max(1, toAnalyze.length)) * 35);
      await prisma.channelScrapeJob.update({
        where: { id: channelScrapeJobId },
        data: { progress },
      });
    }

    // 3) Aggregate into CreatorTasteModel with recency bias (Track A 1.4).
    const scrapedRefs = await prisma.creatorReferenceThumbnail.findMany({
      where: { userId: job.userId, videoId: { in: scrapeVideoIds } },
      select: { videoId: true, hasCustomThumbnail: true },
    });
    const referenceThumbsByVideoId: Record<string, { hasCustomThumbnail: boolean }> = {};
    for (const ref of scrapedRefs) {
      referenceThumbsByVideoId[ref.videoId] = { hasCustomThumbnail: ref.hasCustomThumbnail };
    }

    const analyses = await prisma.creatorThumbnailStyleAnalysis.findMany({
      where: { userId: job.userId, videoId: { in: scrapeVideoIds }, analysisSchemaVersion: analysisVersion },
      select: {
        videoId: true,
        archetype: true,
        faceProminence: true,
        textSizeRatio: true,
        colourTemperature: true,
        contrastLevel: true,
        fontWeight: true,
        emotion: true,
        dominantColors: true,
      },
    });

    const styleAnalysesByVideoId: Record<
      string,
      {
        archetype: ThumbnailArchetype;
        face_prominence: number;
        text_size_ratio: number;
        colour_temperature: string;
        contrast_level: string;
        font_weight: string;
        emotion: ThumbnailEmotionTarget;
        dominant_colors: string[];
      }
    > = {};

    for (const a of analyses) {
      styleAnalysesByVideoId[a.videoId] = {
        archetype: a.archetype as ThumbnailArchetype,
        face_prominence: a.faceProminence,
        text_size_ratio: a.textSizeRatio,
        colour_temperature: a.colourTemperature,
        contrast_level: a.contrastLevel,
        font_weight: a.fontWeight,
        emotion: a.emotion as ThumbnailEmotionTarget,
        dominant_colors: a.dominantColors,
      };
    }

    const tasteModel = aggregateCreatorTasteModelFromChannelScrape({
      userId: job.userId,
      analysisSchemaVersion: analysisVersion,
      recencyOrderedVideoIds: scrapeVideoIds,
      referenceThumbsByVideoId,
      styleAnalysesByVideoId,
    });

    const existingTasteModel = await prisma.creatorTasteModel.findUnique({ where: { userId: job.userId } });
    // Respect explicit preferences: channel scrape should not overwrite pinned dimensions.
    if (existingTasteModel?.source !== "explicit_pref") {
      const baselineMeta = {
        scrape_baseline_archetype: tasteModel.archetype,
        scrape_baseline_at: new Date().toISOString(),
      };
      const mergedParamsCreate = baselineMeta;
      const prevParams =
        existingTasteModel?.parameters && typeof existingTasteModel.parameters === "object"
          ? { ...(existingTasteModel.parameters as Record<string, unknown>) }
          : {};
      delete prevParams.learning_paused;
      delete prevParams.oscillation_detected_at;
      delete prevParams.oscillation_reason;
      delete prevParams.oscillation_distinct_count;
      const mergedParamsUpdate = { ...prevParams, ...baselineMeta };

      await prisma.creatorTasteModel.upsert({
      where: { userId: job.userId },
      create: {
        userId: job.userId,
        archetype: tasteModel.archetype,
        archetypeConfidence: tasteModel.archetype_confidence,
        faceProminence: tasteModel.face_prominence ?? null,
        textSizeRatio: tasteModel.text_size_ratio ?? null,
        colourTemperature: tasteModel.colour_temperature ?? null,
        contrastLevel: tasteModel.contrast_level ?? null,
        fontWeight: tasteModel.font_weight ?? null,
        dominantPalette: tasteModel.dominant_palette ?? [],
        sampleCount: tasteModel.sample_count ?? 0,
        source: "channel_scrape",
        archetypeLocked: false,
        archetypeLockedAt: null,
        parameters: mergedParamsCreate,
      },
      update: {
        archetype: tasteModel.archetype,
        archetypeConfidence: tasteModel.archetype_confidence,
        faceProminence: tasteModel.face_prominence ?? null,
        textSizeRatio: tasteModel.text_size_ratio ?? null,
        colourTemperature: tasteModel.colour_temperature ?? null,
        contrastLevel: tasteModel.contrast_level ?? null,
        fontWeight: tasteModel.font_weight ?? null,
        dominantPalette: tasteModel.dominant_palette ?? [],
        sampleCount: tasteModel.sample_count ?? 0,
        source: "channel_scrape",
        archetypeLocked: false,
        archetypeLockedAt: null,
        parameters: mergedParamsUpdate,
      },
      });
    }

    await prisma.creatorYoutubeConnection.update({
      where: { id: job.connectionId },
      data: {
        lastScrapedAt: safeNow(),
        updatedAt: safeNow(),
      },
    });

    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: {
        status: ChannelScrapeJobStatus.complete,
        progress: 100,
        completedAt: safeNow(),
        error: null,
      },
    });

    logThumbnailObs("channel_scrape_complete", {
      channelScrapeJobId,
      userId: job.userId,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await prisma.channelScrapeJob.update({
      where: { id: channelScrapeJobId },
      data: {
        status: ChannelScrapeJobStatus.failed,
        error: errMsg,
        completedAt: safeNow(),
        progress: 0,
      },
    });
    logThumbnailObs("channel_scrape_failed", {
      channelScrapeJobId,
      userId: job.userId,
      error: errMsg.slice(0, 500),
    });
  } finally {
    try {
      await rm(tempDir, { recursive: true, force: true });
    } catch {
      // ignore temp dir removal errors
    }
  }
}

