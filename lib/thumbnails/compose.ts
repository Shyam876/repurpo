/**
 * Priority 5: Template-based composition of person + screen into one image.
 * fal's youtube-thumbnails model accepts only one image, so we composite with Sharp
 * then run a single style pass. Layout: person left half, screen right half.
 */
import sharp from "sharp";

export interface ComposePersonScreenOptions {
  width?: number;
  height?: number;
}

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;

/**
 * Composite two images side-by-side: person on the left half, screen on the right half.
 * Each image is scaled to cover its half (crop center). Returns a PNG buffer.
 */
export async function composePersonAndScreen(
  personImageBuffer: Buffer,
  screenImageBuffer: Buffer,
  options?: ComposePersonScreenOptions
): Promise<Buffer> {
  const width = options?.width ?? DEFAULT_WIDTH;
  const height = options?.height ?? DEFAULT_HEIGHT;
  const halfWidth = Math.floor(width / 2);

  const [personHalf, screenHalf] = await Promise.all([
    sharp(personImageBuffer)
      .resize(halfWidth, height, { fit: "cover", position: "center" })
      .png()
      .toBuffer(),
    sharp(screenImageBuffer)
      .resize(halfWidth, height, { fit: "cover", position: "center" })
      .png()
      .toBuffer(),
  ]);

  const composite = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
    },
  })
    .png()
    .composite([
      { input: personHalf, left: 0, top: 0 },
      { input: screenHalf, left: halfWidth, top: 0 },
    ])
    .toBuffer();

  return composite;
}
