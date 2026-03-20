-- Add Phase 2 Track B parity fields to thumbnail_briefs.
ALTER TABLE "ThumbnailBrief"
ADD COLUMN "topicTags" TEXT[] DEFAULT ARRAY[]::TEXT[] NOT NULL,
ADD COLUMN "useUploadedPhoto" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "photoId" TEXT,
ADD COLUMN "sourceProjectId" TEXT;
