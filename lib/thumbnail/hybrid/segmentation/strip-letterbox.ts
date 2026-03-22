import sharp from "sharp";

const ROW_DARK_MAX = 15;
/** Only crop if a bar is at least this fraction of the relevant dimension. */
const MIN_BAR_FRACTION = 0.03;

export interface StripLetterboxResult {
  buffer: Buffer;
  cropped: boolean;
}

async function stripHorizontalLetterbox(buffer: Buffer): Promise<StripLetterboxResult> {
  const meta = await sharp(buffer).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (w < 8 || h < 8) {
    return { buffer, cropped: false };
  }

  const { data } = await sharp(buffer).resize(w, h).grayscale().raw().toBuffer({ resolveWithObject: true });
  const grey = new Uint8Array(data);

  const rowMean: number[] = [];
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      sum += grey[y * w + x] ?? 0;
    }
    rowMean.push(sum / w);
  }

  const contentRows: number[] = [];
  for (let y = 0; y < h; y++) {
    if (rowMean[y]! > ROW_DARK_MAX) contentRows.push(y);
  }

  if (contentRows.length === 0) {
    return { buffer, cropped: false };
  }

  const top = contentRows[0]!;
  const bottom = contentRows[contentRows.length - 1]! + 1;

  const topBar = top;
  const bottomBar = h - bottom;
  const significantTop = topBar > h * MIN_BAR_FRACTION;
  const significantBottom = bottomBar > h * MIN_BAR_FRACTION;

  if (!significantTop && !significantBottom && top === 0 && bottom === h) {
    return { buffer, cropped: false };
  }

  if (bottom <= top + 8) {
    return { buffer, cropped: false };
  }

  const out = await sharp(buffer)
    .extract({ left: 0, top, width: w, height: bottom - top })
    .png()
    .toBuffer();

  return { buffer: out, cropped: true };
}

async function stripVerticalPillarbox(buffer: Buffer): Promise<StripLetterboxResult> {
  const meta = await sharp(buffer).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (w < 8 || h < 8) {
    return { buffer, cropped: false };
  }

  const { data } = await sharp(buffer).resize(w, h).grayscale().raw().toBuffer({ resolveWithObject: true });
  const grey = new Uint8Array(data);

  const colMean: number[] = [];
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = 0; y < h; y++) {
      sum += grey[y * w + x] ?? 0;
    }
    colMean.push(sum / h);
  }

  const contentCols: number[] = [];
  for (let x = 0; x < w; x++) {
    if (colMean[x]! > ROW_DARK_MAX) contentCols.push(x);
  }

  if (contentCols.length === 0) {
    return { buffer, cropped: false };
  }

  const left = contentCols[0]!;
  const right = contentCols[contentCols.length - 1]! + 1;

  const leftBar = left;
  const rightBar = w - right;
  const significantLeft = leftBar > w * MIN_BAR_FRACTION;
  const significantRight = rightBar > w * MIN_BAR_FRACTION;

  if (!significantLeft && !significantRight && left === 0 && right === w) {
    return { buffer, cropped: false };
  }

  if (right <= left + 8) {
    return { buffer, cropped: false };
  }

  const out = await sharp(buffer)
    .extract({ left, top: 0, width: right - left, height: h })
    .png()
    .toBuffer();

  return { buffer: out, cropped: true };
}

/**
 * Removes near-black letterbox (horizontal) and pillarbox (vertical) bars before segmentation.
 * Cheap per-row / per-column mean luminance; good enough for black bars on typical uploads.
 */
export async function stripLetterboxPng(buffer: Buffer): Promise<StripLetterboxResult> {
  const hPass = await stripHorizontalLetterbox(buffer);
  const work = hPass.buffer;
  const vPass = await stripVerticalPillarbox(work);
  return {
    buffer: vPass.buffer,
    cropped: hPass.cropped || vPass.cropped,
  };
}
