/** Thrown when foreground segmentation cannot produce a valid RGBA cutout. */
export class SegmentationError extends Error {
  readonly code: string;
  readonly assetId?: string;

  constructor(code: string, message: string, assetId?: string) {
    super(message);
    this.name = "SegmentationError";
    this.code = code;
    this.assetId = assetId;
  }
}
