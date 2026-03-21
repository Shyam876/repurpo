/**
 * Structured one-line logs for operators (grep `[thumbnail-obs]` in log drain).
 * Not a full metrics stack — pairs with external log aggregation / alerts.
 */
export function logThumbnailObs(
  event:
    | "thumbnail_job_failed"
    | "thumbnail_job_complete"
    | "channel_scrape_failed"
    | "channel_scrape_complete"
    | "variant_selected"
    | "taste_model_reset",
  payload: Record<string, string | number | boolean | null | undefined>
): void {
  const line = JSON.stringify({
    obs: "thumbnail-phase4",
    event,
    ts: new Date().toISOString(),
    ...payload,
  });
  if (event.endsWith("failed")) {
    console.warn(`[thumbnail-obs] ${line}`);
  } else {
    console.log(`[thumbnail-obs] ${line}`);
  }
}
