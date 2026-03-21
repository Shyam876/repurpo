-- Track C metadata and multi-format render outputs.
ALTER TABLE "ThumbnailVariant"
ADD COLUMN "templateId" TEXT,
ADD COLUMN "templateVersion" TEXT,
ADD COLUMN "lutId" TEXT,
ADD COLUMN "lutIntensity" DOUBLE PRECISION,
ADD COLUMN "manifestHash" TEXT,
ADD COLUMN "renderMetadata" JSONB,
ADD COLUMN "extensionUsed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "extensionQuality" TEXT;

CREATE TABLE "ThumbnailVariantRender" (
  "id" TEXT NOT NULL,
  "variantId" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "storageKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ThumbnailVariantRender_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ThumbnailVariantRender_variantId_idx" ON "ThumbnailVariantRender"("variantId");
CREATE UNIQUE INDEX "ThumbnailVariantRender_variantId_format_key" ON "ThumbnailVariantRender"("variantId", "format");

ALTER TABLE "ThumbnailVariantRender"
ADD CONSTRAINT "ThumbnailVariantRender_variantId_fkey"
FOREIGN KEY ("variantId") REFERENCES "ThumbnailVariant"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
