-- Person crop vs alpha segmentation pipeline metadata
ALTER TABLE "ThumbnailSegmentationResult" ADD COLUMN IF NOT EXISTS "subjectPipeline" TEXT NOT NULL DEFAULT 'alpha_segment';
ALTER TABLE "ThumbnailSegmentationResult" ADD COLUMN IF NOT EXISTS "cropRectSource" JSONB;
ALTER TABLE "ThumbnailSegmentationResult" ADD COLUMN IF NOT EXISTS "detectorConfidence" DOUBLE PRECISION;
