import sharp from "sharp";

export async function applyVignette(input: Buffer, strength: number): Promise<Buffer> {
  const s = Math.max(0, Math.min(1, strength));
  const meta = await sharp(input).metadata();
  const w = meta.width ?? 1280;
  const h = meta.height ?? 720;
  const svg = `
<svg width="${w}" height="${h}">
  <defs>
    <radialGradient id="v" cx="50%" cy="50%" r="70%">
      <stop offset="0%" stop-color="white" stop-opacity="0"/>
      <stop offset="100%" stop-color="black" stop-opacity="${0.55 * s}"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#v)"/>
</svg>`;
  const overlay = Buffer.from(svg);
  return sharp(input).composite([{ input: overlay, blend: "multiply" }]).png().toBuffer();
}

export async function applyCinematicGrade(input: Buffer): Promise<Buffer> {
  return sharp(input).modulate({ saturation: 1.08, brightness: 1.02 }).png().toBuffer();
}
