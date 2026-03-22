/** S3 key layout (blueprint §8). */

export function segmentationMaskedPngKey(briefId: string, assetId: string): string {
  return `thumbnails/${briefId}/segmentation/${assetId}/subject_masked.png`;
}

export function segmentationMaskKey(briefId: string, assetId: string): string {
  return `thumbnails/${briefId}/segmentation/${assetId}/subject_mask.png`;
}

export function segmentationEnhancedKey(briefId: string, assetId: string): string {
  return `thumbnails/${briefId}/segmentation/${assetId}/subject_enhanced.png`;
}

export function variantBackgroundKey(briefId: string, variantType: string): string {
  return `thumbnails/${briefId}/${variantType}/background.jpg`;
}

export function variantCompositePreKey(briefId: string, variantType: string): string {
  return `thumbnails/${briefId}/${variantType}/composite_pre_coherence.png`;
}

export function variantCompositePostKey(briefId: string, variantType: string): string {
  return `thumbnails/${briefId}/${variantType}/composite_post_coherence.png`;
}

export function variantTextLayerKey(briefId: string, variantType: string): string {
  return `thumbnails/${briefId}/${variantType}/text_layer.png`;
}

export function tempMaskedForCoherenceKey(jobId: string, variantType: string): string {
  return `thumbnails/temp/${jobId}/masked_for_coherence_${variantType}.jpg`;
}
