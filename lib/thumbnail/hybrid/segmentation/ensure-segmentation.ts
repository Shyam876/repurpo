import { prisma } from "../../../db";
import { getObjectBuffer } from "../../../storage";
import { segmentAllForegroundAssets, type SegmentAssetResult } from "./segment-asset";
import { getSubjectPipelineMode } from "./subject-mode";
import { validateStoredSubjectLayer } from "./validate-subject-crop";

/**
 * Ensures every foreground asset has a valid cached segmentation row, or re-runs segmentation.
 * Re-validates stored subject layers from S3; invalidates cache on pipeline mode change.
 */
export async function ensureValidSegmentationForBrief(options: {
  briefId: string;
  assets: Array<{ asset_id: string; asset_type: "frame" | "photo"; storage_path: string }>;
  onFallback: (code: string) => void;
}): Promise<SegmentAssetResult[]> {
  const { briefId, assets, onFallback } = options;

  const segRows = await prisma.thumbnailSegmentationResult.findMany({ where: { briefId } });
  const byAsset = new Map(segRows.map((s) => [s.assetId, s]));

  const mode = getSubjectPipelineMode();
  let needsResegment = segRows.length !== assets.length;

  if (!needsResegment) {
    for (const a of assets) {
      const row = byAsset.get(a.asset_id);
      if (!row) {
        needsResegment = true;
        break;
      }
      if (row.subjectPipeline !== mode) {
        options.onFallback("segmentation_cache_pipeline_mismatch");
        needsResegment = true;
        break;
      }
      const { buffer } = await getObjectBuffer({ key: row.maskedPngStorageKey });
      const v = await validateStoredSubjectLayer(buffer, row.subjectPipeline);
      if (!v.ok) {
        options.onFallback(`segmentation_cache_invalid_${v.code}`);
        needsResegment = true;
        break;
      }
    }
  }

  if (!needsResegment) {
    return segRows.map((r) => ({
      id: r.id,
      provider: r.provider,
      validationCode: r.validationCode ?? "ok",
      degraded: r.degraded ?? false,
    }));
  }

  await prisma.thumbnailSegmentationResult.deleteMany({ where: { briefId } });
  return segmentAllForegroundAssets({
    briefId,
    assets,
    onFallback,
  });
}
