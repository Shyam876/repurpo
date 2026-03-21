import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { downloadToFile, uploadBuffer } from "@/lib/storage";
import { composeTrackCVariant } from "@/lib/thumbnail/render/trackc-composer";
import type { ThumbnailVariantType } from "@/lib/thumbnail/contracts/ThumbnailBrief";

export const runtime = "nodejs";
const MAX_HEADLINE_WORDS = 7;

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export async function POST(
  req: NextRequest,
  { params }: { params: { variant_id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const userId = sessionOr401.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const headlineText =
    typeof (body as { headlineText?: unknown }).headlineText === "string"
      ? (body as { headlineText: string }).headlineText.trim()
      : null;
  const subText =
    typeof (body as { subText?: unknown }).subText === "string"
      ? (body as { subText: string }).subText.trim()
      : undefined;
  if (!headlineText) {
    return NextResponse.json({ error: "headlineText is required" }, { status: 400 });
  }
  if (countWords(headlineText) > MAX_HEADLINE_WORDS) {
    return NextResponse.json(
      { error: `headlineText must be <= ${MAX_HEADLINE_WORDS} words` },
      { status: 400 }
    );
  }

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: params.variant_id, userId },
    include: {
      brief: true,
      sourceFrame: true,
    },
  });
  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });
  if (!variant.sourceFrame?.storagePath) {
    return NextResponse.json({ error: "Variant source frame unavailable for rerender" }, { status: 400 });
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-trackc-text-rerender-"));
  try {
    const sourcePath = path.join(tempDir, "source.png");
    await downloadToFile({ key: variant.sourceFrame.storagePath, destinationPath: sourcePath });

    const composed = await composeTrackCVariant({
      variantType: variant.variantType as ThumbnailVariantType,
      sourceImagePath: sourcePath,
      headlineText,
      subText,
      archetype: variant.brief.archetype,
      colourTemperature: (variant.brief.colourTemperature as "warm" | "neutral" | "cool" | undefined) ?? undefined,
      contrastLevel: (variant.brief.contrastLevel as "low" | "medium" | "high" | undefined) ?? undefined,
      fontFamily: variant.brief.fontFamily ?? undefined,
      fontWeight: variant.fontWeightOverride ?? variant.brief.fontWeight ?? undefined,
      textSizeRatio: variant.textSizeRatioOverride ?? variant.brief.textSizeRatio ?? undefined,
      backgroundTreatment:
        variant.backgroundTreatment === "solid" || variant.backgroundTreatment === "blur"
          ? variant.backgroundTreatment
          : undefined,
      renderTextColour:
        variant.renderTextColour === "white" || variant.renderTextColour === "black"
          ? variant.renderTextColour
          : undefined,
      sourceFrameId: variant.sourceFrameId,
    });

    const projectId = variant.brief.sourceProjectId ?? "unknown";
    const youtubeKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_youtube.png`;
    const instagramKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_instagram.png`;
    const linkedinKey = `creator/${userId}/video/${projectId}/thumb_phase3/${variant.briefId}/variant_${variant.variantType}_linkedin.png`;

    await uploadBuffer({ key: youtubeKey, body: composed.outputs.youtube, contentType: "image/png" });
    await uploadBuffer({ key: instagramKey, body: composed.outputs.instagram, contentType: "image/png" });
    await uploadBuffer({ key: linkedinKey, body: composed.outputs.linkedin, contentType: "image/png" });

    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "youtube" } },
      create: { variantId: variant.id, format: "youtube", width: 1280, height: 720, storageKey: youtubeKey },
      update: { storageKey: youtubeKey, width: 1280, height: 720 },
    });
    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "instagram" } },
      create: { variantId: variant.id, format: "instagram", width: 1080, height: 1080, storageKey: instagramKey },
      update: { storageKey: instagramKey, width: 1080, height: 1080 },
    });
    await prisma.thumbnailVariantRender.upsert({
      where: { variantId_format: { variantId: variant.id, format: "linkedin" } },
      create: { variantId: variant.id, format: "linkedin", width: 1200, height: 628, storageKey: linkedinKey },
      update: { storageKey: linkedinKey, width: 1200, height: 628 },
    });

    await prisma.$transaction([
      prisma.thumbnailVariant.update({
        where: { id: variant.id },
        data: {
          imageStorageKey: youtubeKey,
          imageContrastRatio: composed.contrastRatio,
          renderTextColour: composed.renderTextColour,
          backgroundTreatment: composed.backgroundTreatment,
          templateId: composed.templateId,
          templateVersion: composed.templateVersion,
          lutId: composed.lutId,
          lutIntensity: composed.lutIntensity,
          manifestHash: composed.manifestHash,
          renderMetadata: composed.manifest as unknown as object,
          extensionUsed: composed.extensionUsed,
          extensionQuality: composed.extensionQuality,
          headlineTextOverride: headlineText,
          subTextOverride: subText ?? null,
        },
      }),
    ]);

    return NextResponse.json({ ok: true });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
