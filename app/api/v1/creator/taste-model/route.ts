import { NextRequest, NextResponse } from "next/server";
import type { Prisma, ThumbnailArchetype } from "@prisma/client";

import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import {
  THUMBNAIL_ARCHETYPES,
  THUMBNAIL_COLOUR_TEMPERATURES,
  THUMBNAIL_CONTRAST_LEVELS,
  THUMBNAIL_FONT_WEIGHTS,
} from "@/lib/thumbnail/contracts/ThumbnailBrief";
import { mapCreatorTasteModelToContract } from "@/lib/thumbnail/serialize/mapCreatorTasteModelToContract";
import {
  dimensionsFromPatchBody,
  mergeParametersWithExplicitDimensions,
} from "@/lib/thumbnail/taste/explicitDimensions";

export async function GET(_req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!tm) {
    return NextResponse.json({ error: "Taste model not found" }, { status: 404 });
  }

  return NextResponse.json({ tasteModel: mapCreatorTasteModelToContract(tm) }, { status: 200 });
}

/**
 * PATCH /api/v1/creator/taste-model — partial explicit preferences (`source: explicit_pref`).
 * Learning loop must not overwrite explicit dimensions (enforced in applySelectionToTasteModel).
 */
export async function PATCH(req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const data: {
    archetype?: ThumbnailArchetype;
    archetypeConfidence?: number;
    faceProminence?: number | null;
    textSizeRatio?: number | null;
    colourTemperature?: string | null;
    contrastLevel?: string | null;
    fontWeight?: string | null;
    fontFamily?: string | null;
    source?: string;
  } = { source: "explicit_pref" };

  if (body.archetype != null) {
    const a = String(body.archetype);
    if (!THUMBNAIL_ARCHETYPES.includes(a as (typeof THUMBNAIL_ARCHETYPES)[number])) {
      return NextResponse.json({ error: "Invalid archetype" }, { status: 400 });
    }
    data.archetype = a as ThumbnailArchetype;
  }

  if (body.archetype_confidence != null) {
    const n = Number(body.archetype_confidence);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      return NextResponse.json({ error: "archetype_confidence must be between 0 and 1" }, { status: 400 });
    }
    data.archetypeConfidence = n;
  }

  if (body.face_prominence != null) {
    const n = Number(body.face_prominence);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      return NextResponse.json({ error: "face_prominence must be between 0 and 1" }, { status: 400 });
    }
    data.faceProminence = n;
  }

  if (body.text_size_ratio != null) {
    const n = Number(body.text_size_ratio);
    if (!Number.isFinite(n) || n < 0.5 || n > 1.5) {
      return NextResponse.json({ error: "text_size_ratio must be between 0.5 and 1.5" }, { status: 400 });
    }
    data.textSizeRatio = n;
  }

  if (body.colour_temperature != null) {
    const v = String(body.colour_temperature);
    if (!THUMBNAIL_COLOUR_TEMPERATURES.includes(v as (typeof THUMBNAIL_COLOUR_TEMPERATURES)[number])) {
      return NextResponse.json({ error: "Invalid colour_temperature" }, { status: 400 });
    }
    data.colourTemperature = v;
  }

  if (body.contrast_level != null) {
    const v = String(body.contrast_level);
    if (!THUMBNAIL_CONTRAST_LEVELS.includes(v as (typeof THUMBNAIL_CONTRAST_LEVELS)[number])) {
      return NextResponse.json({ error: "Invalid contrast_level" }, { status: 400 });
    }
    data.contrastLevel = v;
  }

  if (body.font_weight != null) {
    const v = String(body.font_weight);
    if (!THUMBNAIL_FONT_WEIGHTS.includes(v as (typeof THUMBNAIL_FONT_WEIGHTS)[number])) {
      return NextResponse.json({ error: "Invalid font_weight" }, { status: 400 });
    }
    data.fontWeight = v;
  }

  if (body.font_family != null) {
    data.fontFamily = String(body.font_family).trim() || null;
  }

  const keysSet = new Set([
    "archetype",
    "archetype_confidence",
    "face_prominence",
    "text_size_ratio",
    "colour_temperature",
    "contrast_level",
    "font_weight",
    "font_family",
  ]);
  const hasAny = Object.keys(body).some((k) => keysSet.has(k));
  if (!hasAny) {
    return NextResponse.json({ error: "No supported fields to update" }, { status: 400 });
  }

  const incomingExplicitDims = dimensionsFromPatchBody(body);
  const existing = await prisma.creatorTasteModel.findUnique({ where: { userId } });

  const { source: _s, ...patch } = data;

  if (!existing) {
    const archetype = patch.archetype ?? "text_dominant";
    const created = await prisma.creatorTasteModel.create({
      data: {
        userId,
        archetype,
        archetypeConfidence: patch.archetypeConfidence ?? 0.5,
        faceProminence: patch.faceProminence ?? null,
        textSizeRatio: patch.textSizeRatio ?? null,
        colourTemperature: patch.colourTemperature ?? null,
        contrastLevel: patch.contrastLevel ?? null,
        fontWeight: patch.fontWeight ?? null,
        fontFamily: patch.fontFamily ?? null,
        dominantPalette: [],
        sampleCount: 0,
        source: "explicit_pref",
        archetypeLocked: false,
        archetypeLockedAt: null,
        parameters: mergeParametersWithExplicitDimensions(
          null,
          incomingExplicitDims
        ) as Prisma.InputJsonValue,
      },
    });
    return NextResponse.json({ tasteModel: mapCreatorTasteModelToContract(created) }, { status: 200 });
  }

  const updated = await prisma.creatorTasteModel.update({
    where: { userId },
    data: {
      ...patch,
      source: "explicit_pref",
      ...(body.archetype != null ? { oscillationGuard: false } : {}),
      parameters: mergeParametersWithExplicitDimensions(
        existing.parameters,
        incomingExplicitDims
      ) as Prisma.InputJsonValue,
    },
  });

  return NextResponse.json({ tasteModel: mapCreatorTasteModelToContract(updated) }, { status: 200 });
}

