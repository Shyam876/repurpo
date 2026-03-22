-- Optional audit fields for hybrid segmentation quality / degraded paths
ALTER TABLE "ThumbnailSegmentationResult" ADD COLUMN IF NOT EXISTS "validationCode" TEXT;
ALTER TABLE "ThumbnailSegmentationResult" ADD COLUMN IF NOT EXISTS "degraded" BOOLEAN NOT NULL DEFAULT false;
