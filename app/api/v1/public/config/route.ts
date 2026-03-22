import { NextResponse } from "next/server";

import {
  isHybridThumbnailPipelineEnabled,
  isLegacyProcessJobThumbnailsDisabled,
} from "@/lib/thumbnail/feature-flags";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/public/config — no auth; safe flags for client UI (cutover toggles).
 */
export async function GET() {
  return NextResponse.json(
    {
      thumbnail_legacy_process_job_disabled: isLegacyProcessJobThumbnailsDisabled(),
      thumbnail_hybrid_enabled: isHybridThumbnailPipelineEnabled(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
