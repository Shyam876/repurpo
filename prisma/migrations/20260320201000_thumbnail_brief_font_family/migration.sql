-- Add doc-aligned font family field to thumbnail briefs.
ALTER TABLE "ThumbnailBrief"
ADD COLUMN "fontFamily" TEXT;
