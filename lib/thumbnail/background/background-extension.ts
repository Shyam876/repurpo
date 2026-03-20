/**
 * Phase 0 background extension gating.
 *
 * The docs require that background extension:
 * - is only enabled under narrow layout need
 * - is background-only (no new subjects)
 * - has a QA/quality check; if it fails, we must fall back to a safe background
 *
 * Phase 0 does not implement the actual extension model yet. This module
 * provides the deterministic gating + fallback behavior so it cannot be enabled
 * accidentally.
 */

export async function maybeApplyBackgroundExtension(options: {
  /**
   * The current layout template is explicitly requesting background extension
   * (tight region-of-interest, no subject extension).
   */
  layoutRequiresExtension: boolean;
  /**
   * Already-rendered background layer buffer we can safely fall back to.
   */
  backgroundPngBuffer: Buffer;
}): Promise<{
  buffer: Buffer;
  usedExtension: boolean;
  fallbackReason?: string;
}> {
  const { layoutRequiresExtension, backgroundPngBuffer } = options;

  if (!layoutRequiresExtension) {
    return { buffer: backgroundPngBuffer, usedExtension: false, fallbackReason: "layout does not require extension" };
  }

  const enabled = process.env.THUMBNAIL_BG_EXTENSION_ENABLED?.trim().toLowerCase() === "true";
  if (!enabled) {
    return { buffer: backgroundPngBuffer, usedExtension: false, fallbackReason: "extension not enabled in env" };
  }

  // Actual background extension is not implemented in Phase 0.
  // Deterministic safety: treat QA as failed -> fall back.
  return { buffer: backgroundPngBuffer, usedExtension: false, fallbackReason: "extension QA not available in Phase 0" };
}

