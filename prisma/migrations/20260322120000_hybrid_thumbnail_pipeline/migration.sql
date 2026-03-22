-- Hybrid thumbnail pipeline: VideoFrame scoring, brief/variant/job/taste extensions, segmentation table.

-- CreatorTasteModel
ALTER TABLE "CreatorTasteModel" ADD COLUMN IF NOT EXISTS "templateAffinity" JSONB;
ALTER TABLE "CreatorTasteModel" ADD COLUMN IF NOT EXISTS "textTemplateAffinity" JSONB;
ALTER TABLE "CreatorTasteModel" ADD COLUMN IF NOT EXISTS "pinnedDimensions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "CreatorTasteModel" ADD COLUMN IF NOT EXISTS "selectionCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CreatorTasteModel" ADD COLUMN IF NOT EXISTS "oscillationGuard" BOOLEAN NOT NULL DEFAULT false;

-- ThumbnailGenerationJob
ALTER TABLE "ThumbnailGenerationJob" ADD COLUMN IF NOT EXISTS "currentStage" TEXT;
ALTER TABLE "ThumbnailGenerationJob" ADD COLUMN IF NOT EXISTS "fallbackUsed" TEXT;
ALTER TABLE "ThumbnailGenerationJob" ADD COLUMN IF NOT EXISTS "hybridPipelineVersion" TEXT;
ALTER TABLE "ThumbnailGenerationJob" ADD COLUMN IF NOT EXISTS "partialArtifactKeys" JSONB;

-- ThumbnailBrief
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "foregroundAssets" JSONB;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "backgroundSourceId" TEXT;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "placementMap" JSONB;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "variantSpecs" JSONB;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "enhancementTemplatesDefault" JSONB;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "contentContextSnapshot" JSONB;
ALTER TABLE "ThumbnailBrief" ADD COLUMN IF NOT EXISTS "dominantPaletteSnapshot" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- ThumbnailVariant
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "backgroundStorageKey" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "compositePreCoherenceKey" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "compositePostCoherenceKey" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "textLayerStorageKey" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "backgroundTemplateKey" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "fluxSeed" INTEGER;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "regenerationCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "regeneratedFromId" TEXT;
ALTER TABLE "ThumbnailVariant" ADD COLUMN IF NOT EXISTS "textTemplateId" TEXT;

-- VideoFrame
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "faceDetected" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "faceCount" INTEGER;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "expressionQuality" DOUBLE PRECISION;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "isUiFrame" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "disqualified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "disqualifyReason" TEXT;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "lightingScore" DOUBLE PRECISION;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "compositeScore" DOUBLE PRECISION;
ALTER TABLE "VideoFrame" ADD COLUMN IF NOT EXISTS "scenicScore" DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS "VideoFrame_briefId_compositeScore_idx" ON "VideoFrame"("briefId", "compositeScore");

-- VideoPhoto
ALTER TABLE "VideoPhoto" ADD COLUMN IF NOT EXISTS "projectId" TEXT;
CREATE INDEX IF NOT EXISTS "VideoPhoto_projectId_idx" ON "VideoPhoto"("projectId");

-- ThumbnailSegmentationResult
CREATE TABLE IF NOT EXISTS "ThumbnailSegmentationResult" (
    "id" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "assetType" TEXT NOT NULL,
    "maskedPngStorageKey" TEXT NOT NULL,
    "maskStorageKey" TEXT NOT NULL,
    "faceBoundingBoxes" JSONB NOT NULL,
    "subjectBbox" JSONB NOT NULL,
    "provider" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ThumbnailSegmentationResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ThumbnailSegmentationResult_briefId_idx" ON "ThumbnailSegmentationResult"("briefId");
CREATE INDEX IF NOT EXISTS "ThumbnailSegmentationResult_briefId_assetId_idx" ON "ThumbnailSegmentationResult"("briefId", "assetId");

DO $$ BEGIN
  ALTER TABLE "ThumbnailSegmentationResult" ADD CONSTRAINT "ThumbnailSegmentationResult_briefId_fkey"
    FOREIGN KEY ("briefId") REFERENCES "ThumbnailBrief"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "VideoPhoto" ADD CONSTRAINT "VideoPhoto_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ThumbnailVariant" ADD CONSTRAINT "ThumbnailVariant_regeneratedFromId_fkey"
    FOREIGN KEY ("regeneratedFromId") REFERENCES "ThumbnailVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
