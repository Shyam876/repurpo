-- Hygiene guard: ensure CreatorTasteModel.fontFamily exists for environments
-- where earlier migration naming/order differed.
ALTER TABLE "CreatorTasteModel"
ADD COLUMN IF NOT EXISTS "fontFamily" TEXT;
