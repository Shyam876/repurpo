-- Variant-local text overrides for Track C text edits.
ALTER TABLE "ThumbnailVariant"
ADD COLUMN "headlineTextOverride" TEXT,
ADD COLUMN "subTextOverride" TEXT;
