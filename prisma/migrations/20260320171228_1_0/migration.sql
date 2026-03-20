-- CreateEnum
CREATE TYPE "ThumbnailVariantType" AS ENUM ('safe', 'bold', 'curiosity_gap', 'minimal');

-- CreateEnum
CREATE TYPE "ThumbnailEmotionTarget" AS ENUM ('curiosity', 'shock', 'warmth', 'hype', 'authority');

-- CreateEnum
CREATE TYPE "ThumbnailArchetype" AS ENUM ('face_forward', 'text_dominant', 'split_panel', 'cinematic_wide', 'product_focus', 'curiosity_gap');

-- CreateEnum
CREATE TYPE "ThumbnailJobStatus" AS ENUM ('queued', 'extracting_frames', 'scoring', 'generating_brief', 'composing', 'complete', 'failed');

-- CreateEnum
CREATE TYPE "CreatorYoutubeTokenStatus" AS ENUM ('valid', 'missing_refresh', 'needs_reauth');

-- CreateEnum
CREATE TYPE "ChannelScrapeJobStatus" AS ENUM ('queued', 'scraping', 'complete', 'failed', 'skipped');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "candidateFrames" JSONB,
ADD COLUMN     "candidateFramesError" TEXT,
ADD COLUMN     "candidateFramesProgress" INTEGER,
ADD COLUMN     "candidateFramesStatus" TEXT,
ADD COLUMN     "candidateFramesStep" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passwordHash" TEXT;

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationToken" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "CreatorTasteModel" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "schemaVersion" TEXT NOT NULL DEFAULT 'creator-taste-model-v1',
    "archetype" "ThumbnailArchetype" NOT NULL,
    "archetypeConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "faceProminence" DOUBLE PRECISION,
    "textSizeRatio" DOUBLE PRECISION,
    "colourTemperature" TEXT,
    "contrastLevel" TEXT,
    "fontWeight" TEXT,
    "parameters" JSONB,
    "dominantPalette" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sampleCount" INTEGER NOT NULL DEFAULT 0,
    "lastUpdated" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT,
    "archetypeLocked" BOOLEAN NOT NULL DEFAULT false,
    "archetypeLockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorTasteModel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorTasteModelUpdateHistory" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT,
    "reason" TEXT,
    "beforeParams" JSONB,
    "afterParams" JSONB,
    "observed" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorTasteModelUpdateHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThumbnailGenerationJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "status" "ThumbnailJobStatus" NOT NULL DEFAULT 'queued',
    "progress" INTEGER,
    "estimatedSecondsRemaining" INTEGER,
    "error" TEXT,
    "briefId" TEXT,
    "variantIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThumbnailGenerationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThumbnailBrief" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "schemaVersion" TEXT NOT NULL,
    "headlineText" TEXT NOT NULL,
    "subText" TEXT,
    "emotionTarget" "ThumbnailEmotionTarget" NOT NULL,
    "archetype" "ThumbnailArchetype" NOT NULL,
    "faceProminence" DOUBLE PRECISION,
    "textSizeRatio" DOUBLE PRECISION,
    "colourTemperature" TEXT,
    "contrastLevel" TEXT,
    "fontWeight" TEXT,
    "primaryFrameId" TEXT,
    "secondaryFrameId" TEXT,
    "generationJobId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThumbnailBrief_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThumbnailVariant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "variantType" "ThumbnailVariantType" NOT NULL,
    "sourceFrameId" TEXT,
    "backgroundTreatment" TEXT,
    "renderTextColour" TEXT,
    "textSizeRatioOverride" DOUBLE PRECISION,
    "fontWeightOverride" TEXT,
    "imageStorageKey" TEXT,
    "imageContrastRatio" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThumbnailVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThumbnailSelectionEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "selectedVariantType" "ThumbnailVariantType" NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ThumbnailSelectionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThumbnailSelectionAbandonmentEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "archetype" "ThumbnailArchetype" NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ThumbnailSelectionAbandonmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoFrame" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT,
    "timestampMs" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sharpnessScore" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoFrame_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoPhoto" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT,
    "storagePath" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "faceDetected" BOOLEAN,
    "qualityWarning" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorYoutubeConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "youtubeChannelId" TEXT,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiresAt" INTEGER,
    "scope" TEXT,
    "tokenStatus" "CreatorYoutubeTokenStatus" NOT NULL DEFAULT 'missing_refresh',
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastScrapedAt" TIMESTAMP(3),

    CONSTRAINT "CreatorYoutubeConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelScrapeJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "connectionId" TEXT,
    "youtubeChannelId" TEXT,
    "status" "ChannelScrapeJobStatus" NOT NULL DEFAULT 'queued',
    "progress" INTEGER,
    "estimatedSecondsRemaining" INTEGER,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelScrapeJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorReferenceThumbnail" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "storageKey" TEXT,
    "thumbnailSource" TEXT NOT NULL,
    "downloadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hasCustomThumbnail" BOOLEAN NOT NULL DEFAULT false,
    "analysisStatus" TEXT,
    "analysisSchemaVersion" TEXT,
    "analyzedAt" TIMESTAMP(3),
    "analysisError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorReferenceThumbnail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorThumbnailStyleAnalysis" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "analysisSchemaVersion" TEXT NOT NULL,
    "archetype" "ThumbnailArchetype" NOT NULL,
    "faceProminence" DOUBLE PRECISION NOT NULL,
    "textSizeRatio" DOUBLE PRECISION NOT NULL,
    "colourTemperature" TEXT NOT NULL,
    "contrastLevel" TEXT NOT NULL,
    "fontWeight" TEXT NOT NULL,
    "emotion" "ThumbnailEmotionTarget" NOT NULL,
    "dominantColors" TEXT[],
    "analyzedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rawProviderResponse" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorThumbnailStyleAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_providerAccountId_key" ON "Account"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_sessionToken_key" ON "Session"("sessionToken");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_identifier_token_key" ON "VerificationToken"("identifier", "token");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorTasteModel_userId_key" ON "CreatorTasteModel"("userId");

-- CreateIndex
CREATE INDEX "CreatorTasteModelUpdateHistory_userId_idx" ON "CreatorTasteModelUpdateHistory"("userId");

-- CreateIndex
CREATE INDEX "ThumbnailBrief_userId_idx" ON "ThumbnailBrief"("userId");

-- CreateIndex
CREATE INDEX "ThumbnailVariant_userId_idx" ON "ThumbnailVariant"("userId");

-- CreateIndex
CREATE INDEX "ThumbnailVariant_briefId_idx" ON "ThumbnailVariant"("briefId");

-- CreateIndex
CREATE UNIQUE INDEX "ThumbnailVariant_briefId_variantType_key" ON "ThumbnailVariant"("briefId", "variantType");

-- CreateIndex
CREATE INDEX "ThumbnailSelectionEvent_userId_idx" ON "ThumbnailSelectionEvent"("userId");

-- CreateIndex
CREATE INDEX "ThumbnailSelectionEvent_briefId_idx" ON "ThumbnailSelectionEvent"("briefId");

-- CreateIndex
CREATE INDEX "ThumbnailSelectionAbandonmentEvent_userId_idx" ON "ThumbnailSelectionAbandonmentEvent"("userId");

-- CreateIndex
CREATE INDEX "ThumbnailSelectionAbandonmentEvent_briefId_idx" ON "ThumbnailSelectionAbandonmentEvent"("briefId");

-- CreateIndex
CREATE INDEX "VideoFrame_userId_idx" ON "VideoFrame"("userId");

-- CreateIndex
CREATE INDEX "VideoFrame_briefId_idx" ON "VideoFrame"("briefId");

-- CreateIndex
CREATE INDEX "VideoFrame_briefId_sharpnessScore_idx" ON "VideoFrame"("briefId", "sharpnessScore");

-- CreateIndex
CREATE INDEX "VideoPhoto_userId_idx" ON "VideoPhoto"("userId");

-- CreateIndex
CREATE INDEX "VideoPhoto_briefId_idx" ON "VideoPhoto"("briefId");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorYoutubeConnection_userId_key" ON "CreatorYoutubeConnection"("userId");

-- CreateIndex
CREATE INDEX "CreatorReferenceThumbnail_userId_idx" ON "CreatorReferenceThumbnail"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorReferenceThumbnail_userId_videoId_key" ON "CreatorReferenceThumbnail"("userId", "videoId");

-- CreateIndex
CREATE INDEX "CreatorThumbnailStyleAnalysis_userId_idx" ON "CreatorThumbnailStyleAnalysis"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorThumbnailStyleAnalysis_userId_videoId_analysisSchema_key" ON "CreatorThumbnailStyleAnalysis"("userId", "videoId", "analysisSchemaVersion");

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreatorTasteModel" ADD CONSTRAINT "CreatorTasteModel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreatorTasteModelUpdateHistory" ADD CONSTRAINT "CreatorTasteModelUpdateHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailGenerationJob" ADD CONSTRAINT "ThumbnailGenerationJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailGenerationJob" ADD CONSTRAINT "ThumbnailGenerationJob_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailBrief" ADD CONSTRAINT "ThumbnailBrief_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailBrief" ADD CONSTRAINT "ThumbnailBrief_primaryFrameId_fkey" FOREIGN KEY ("primaryFrameId") REFERENCES "VideoFrame"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailBrief" ADD CONSTRAINT "ThumbnailBrief_secondaryFrameId_fkey" FOREIGN KEY ("secondaryFrameId") REFERENCES "VideoFrame"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailBrief" ADD CONSTRAINT "ThumbnailBrief_generationJobId_fkey" FOREIGN KEY ("generationJobId") REFERENCES "ThumbnailGenerationJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailVariant" ADD CONSTRAINT "ThumbnailVariant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailVariant" ADD CONSTRAINT "ThumbnailVariant_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailVariant" ADD CONSTRAINT "ThumbnailVariant_sourceFrameId_fkey" FOREIGN KEY ("sourceFrameId") REFERENCES "VideoFrame"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailSelectionEvent" ADD CONSTRAINT "ThumbnailSelectionEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailSelectionEvent" ADD CONSTRAINT "ThumbnailSelectionEvent_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailSelectionEvent" ADD CONSTRAINT "ThumbnailSelectionEvent_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ThumbnailVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailSelectionAbandonmentEvent" ADD CONSTRAINT "ThumbnailSelectionAbandonmentEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThumbnailSelectionAbandonmentEvent" ADD CONSTRAINT "ThumbnailSelectionAbandonmentEvent_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoFrame" ADD CONSTRAINT "VideoFrame_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoFrame" ADD CONSTRAINT "VideoFrame_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoPhoto" ADD CONSTRAINT "VideoPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoPhoto" ADD CONSTRAINT "VideoPhoto_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreatorYoutubeConnection" ADD CONSTRAINT "CreatorYoutubeConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelScrapeJob" ADD CONSTRAINT "ChannelScrapeJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelScrapeJob" ADD CONSTRAINT "ChannelScrapeJob_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CreatorYoutubeConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreatorReferenceThumbnail" ADD CONSTRAINT "CreatorReferenceThumbnail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreatorThumbnailStyleAnalysis" ADD CONSTRAINT "CreatorThumbnailStyleAnalysis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
