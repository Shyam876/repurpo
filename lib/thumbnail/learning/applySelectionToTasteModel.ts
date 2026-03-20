import { prisma } from "@/lib/db";

import type { ThumbnailArchetype, ThumbnailVariantType } from "../contracts/ThumbnailBrief";

export type TasteModelSelectionSource = "user_selection" | "explicit_pref";

const ALPHA = 0.3;
const LOCK_CONFIDENCE = 0.95;

function isExplicitSource(source: TasteModelSelectionSource | null | undefined): boolean {
  return source === "explicit_pref";
}

type ParamsSnapshot = {
  archetype: ThumbnailArchetype;
  archetypeConfidence: number;
  faceProminence: number | null;
  textSizeRatio: number | null;
  colourTemperature: string | null;
  contrastLevel: string | null;
  fontWeight: string | null;
  archetypeLocked: boolean;
  source: string | null;
};

type CategoryWeightMap = Record<string, number>;
type TasteModelLearningParams = {
  colour_temperature_weights?: CategoryWeightMap;
  contrast_level_weights?: CategoryWeightMap;
  font_weight_weights?: CategoryWeightMap;
};

function argMaxDeterministic(items: CategoryWeightMap): string | null {
  const entries = Object.entries(items);
  if (!entries.length) return null;
  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0]);
  });
  return entries[0]?.[0] ?? null;
}

function emaUpdateWeights(
  oldWeights: CategoryWeightMap,
  observedCategory: string,
  alpha: number
): CategoryWeightMap {
  const next: CategoryWeightMap = {};
  const decay = 1 - alpha;
  for (const [k, v] of Object.entries(oldWeights)) {
    next[k] = v * decay;
  }
  next[observedCategory] = (oldWeights[observedCategory] ?? 0) * decay + alpha * 1;
  return next;
}

function snapshotTasteModel(tm: {
  archetype: ThumbnailArchetype;
  archetypeConfidence: number;
  faceProminence: number | null;
  textSizeRatio: number | null;
  colourTemperature: string | null;
  contrastLevel: string | null;
  fontWeight: string | null;
  archetypeLocked: boolean;
  source: string | null;
}): ParamsSnapshot {
  return {
    archetype: tm.archetype,
    archetypeConfidence: tm.archetypeConfidence,
    faceProminence: tm.faceProminence,
    textSizeRatio: tm.textSizeRatio,
    colourTemperature: tm.colourTemperature,
    contrastLevel: tm.contrastLevel,
    fontWeight: tm.fontWeight,
    archetypeLocked: tm.archetypeLocked,
    source: tm.source,
  };
}

export async function applySelectionToTasteModel(options: {
  userId: string;
  briefId: string;
  variantId: string;
  selectedVariantType: ThumbnailVariantType;
  source: TasteModelSelectionSource;
}): Promise<void> {
  const { userId, briefId, selectedVariantType, source, variantId } = options;

  // Explicit preference updates are handled elsewhere; learning loop must not overwrite them.
  if (isExplicitSource(source)) {
    return;
  }

  const brief = await prisma.thumbnailBrief.findUnique({
    where: { id: briefId },
    select: {
      id: true,
      archetype: true,
      faceProminence: true,
      textSizeRatio: true,
      colourTemperature: true,
      contrastLevel: true,
      fontWeight: true,
    },
  });

  if (!brief) throw new Error(`ThumbnailBrief not found: ${briefId}`);

  const existingTasteModel = await prisma.creatorTasteModel.findUnique({
    where: { userId },
  });

  const beforeSnapshot = existingTasteModel
    ? snapshotTasteModel({
        archetype: existingTasteModel.archetype,
        archetypeConfidence: existingTasteModel.archetypeConfidence,
        faceProminence: existingTasteModel.faceProminence ?? null,
        textSizeRatio: existingTasteModel.textSizeRatio ?? null,
        colourTemperature: existingTasteModel.colourTemperature ?? null,
        contrastLevel: existingTasteModel.contrastLevel ?? null,
        fontWeight: existingTasteModel.fontWeight ?? null,
        archetypeLocked: existingTasteModel.archetypeLocked,
        source: existingTasteModel.source ?? null,
      })
    : null;

  // If taste model is manually pinned, never overwrite it.
  if (existingTasteModel?.source === "explicit_pref") return;

  if (!existingTasteModel) {
    const params: TasteModelLearningParams = {
      colour_temperature_weights: brief.colourTemperature
        ? { [brief.colourTemperature]: 1 }
        : undefined,
      contrast_level_weights: brief.contrastLevel
        ? { [brief.contrastLevel]: 1 }
        : undefined,
      font_weight_weights: brief.fontWeight
        ? { [brief.fontWeight]: 1 }
        : undefined,
    };

    await prisma.creatorTasteModel.create({
      data: {
        userId,
        archetype: brief.archetype,
        archetypeConfidence: 0.5,
        faceProminence: brief.faceProminence ?? null,
        textSizeRatio: brief.textSizeRatio ?? null,
        colourTemperature: brief.colourTemperature ?? null,
        contrastLevel: brief.contrastLevel ?? null,
        fontWeight: brief.fontWeight ?? null,
        dominantPalette: [],
        sampleCount: 0,
        source,
        archetypeLocked: false,
        parameters: params as any,
      },
    });

    await prisma.creatorTasteModelUpdateHistory.create({
      data: {
        userId,
        source,
        reason: "init_from_first_selection",
        beforeParams: undefined,
        afterParams: {
          archetype: brief.archetype,
        },
        observed: {
          variantId,
          selectedVariantType,
          briefId,
          briefFields: {
            archetype: brief.archetype,
            faceProminence: brief.faceProminence,
            textSizeRatio: brief.textSizeRatio,
            colourTemperature: brief.colourTemperature,
            contrastLevel: brief.contrastLevel,
            fontWeight: brief.fontWeight,
          },
        },
      },
    });

    return;
  }

  const observedArchetype = brief.archetype;
  const currentlyLockedArchetype = existingTasteModel.archetype;
  const currentlyLocked = existingTasteModel.archetypeLocked;
  const lockedMismatch = currentlyLocked && observedArchetype !== currentlyLockedArchetype;

  // Archetype lock rule: if same archetype selected 3 times in a row, lock it.
  const last3Selections = await prisma.thumbnailSelectionEvent.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: {
      source: true,
      createdAt: true,
      brief: {
        select: { archetype: true },
      },
    },
  });

  const nonExplicit = last3Selections.filter((e) => e.source !== "explicit_pref");
  const has3NonExplicit = nonExplicit.length === 3;
  const allSameArchetype =
    has3NonExplicit && nonExplicit.every((e) => e.brief.archetype === nonExplicit[0]?.brief.archetype);

  let nextArchetypeLocked = existingTasteModel.archetypeLocked;
  let nextArchetype = existingTasteModel.archetype;
  let nextConfidence = existingTasteModel.archetypeConfidence;

  if (currentlyLocked) {
    // Once locked, always keep the locked archetype; selection does not explore alternatives.
    nextArchetypeLocked = true;
    nextArchetype = existingTasteModel.archetype;
    nextConfidence = (1 - ALPHA) * existingTasteModel.archetypeConfidence + ALPHA * 1;
  } else if (allSameArchetype) {
    nextArchetypeLocked = true;
    nextArchetype = nonExplicit[0]!.brief.archetype;
    nextConfidence = LOCK_CONFIDENCE;
  } else {
    // EMA update of confidence toward whether the selection matches the current archetype.
    const match = existingTasteModel.archetype === observedArchetype ? 1 : 0;
    nextConfidence = (1 - ALPHA) * existingTasteModel.archetypeConfidence + ALPHA * match;
  }

  // Numeric params via EMA targets the selected brief's inferred rendering params.
  // If archetype is locked and user is selecting a different archetype, do not explore (skip updates).
  let nextFaceProminence = existingTasteModel.faceProminence;
  let nextTextSizeRatio = existingTasteModel.textSizeRatio;
  let nextColourTemperature = existingTasteModel.colourTemperature;
  let nextContrastLevel = existingTasteModel.contrastLevel;
  let nextFontWeight = existingTasteModel.fontWeight;

  const learningParams = (existingTasteModel.parameters ?? {}) as TasteModelLearningParams;
  let paramsNextToPersist: TasteModelLearningParams | undefined;

  if (!lockedMismatch && !isExplicitSource(source) && existingTasteModel.source !== "explicit_pref") {
    if (brief.faceProminence != null) {
      const oldVal = nextFaceProminence ?? brief.faceProminence;
      nextFaceProminence = (1 - ALPHA) * oldVal + ALPHA * brief.faceProminence;
    }
    if (brief.textSizeRatio != null) {
      const oldVal = nextTextSizeRatio ?? brief.textSizeRatio;
      nextTextSizeRatio = (1 - ALPHA) * oldVal + ALPHA * brief.textSizeRatio;
    }

    // Categorical fields: deterministic EMA-like weights (stored in parameters JSON).
    const paramsNext: TasteModelLearningParams = { ...learningParams };

    if (brief.colourTemperature != null) {
      paramsNext.colour_temperature_weights = emaUpdateWeights(
        paramsNext.colour_temperature_weights ?? {},
        brief.colourTemperature,
        ALPHA
      );
      nextColourTemperature = argMaxDeterministic(paramsNext.colour_temperature_weights ?? {}) ?? nextColourTemperature;
    }

    if (brief.contrastLevel != null) {
      paramsNext.contrast_level_weights = emaUpdateWeights(
        paramsNext.contrast_level_weights ?? {},
        brief.contrastLevel,
        ALPHA
      );
      nextContrastLevel = argMaxDeterministic(paramsNext.contrast_level_weights ?? {}) ?? nextContrastLevel;
    }

    if (brief.fontWeight != null) {
      paramsNext.font_weight_weights = emaUpdateWeights(
        paramsNext.font_weight_weights ?? {},
        brief.fontWeight,
        ALPHA
      );
      nextFontWeight = argMaxDeterministic(paramsNext.font_weight_weights ?? {}) ?? nextFontWeight;
    }

    // Persist categorical EMA weights for future deterministic updates.
    paramsNextToPersist = paramsNext;
  }

  const updated = await prisma.creatorTasteModel.update({
    where: { userId },
    data: {
      archetype: nextArchetype,
      archetypeConfidence: nextConfidence,
      faceProminence: nextFaceProminence,
      textSizeRatio: nextTextSizeRatio,
      colourTemperature: nextColourTemperature,
      contrastLevel: nextContrastLevel,
      fontWeight: nextFontWeight,
      source,
      archetypeLocked: nextArchetypeLocked,
      archetypeLockedAt: nextArchetypeLocked ? existingTasteModel.archetypeLockedAt ?? new Date() : null,
      parameters: paramsNextToPersist ? (paramsNextToPersist as any) : existingTasteModel.parameters,
    },
  });

  await prisma.creatorTasteModelUpdateHistory.create({
    data: {
      userId,
      source,
      reason: nextArchetypeLocked !== existingTasteModel.archetypeLocked ? "archetype_lock" : "ema_update",
      beforeParams: beforeSnapshot ?? undefined,
      afterParams: {
        archetype: updated.archetype,
        archetypeConfidence: updated.archetypeConfidence,
        faceProminence: updated.faceProminence,
        textSizeRatio: updated.textSizeRatio,
        colourTemperature: updated.colourTemperature,
        contrastLevel: updated.contrastLevel,
        fontWeight: updated.fontWeight,
      },
      observed: {
        variantId,
        selectedVariantType,
        briefId,
        briefFields: {
          archetype: brief.archetype,
          faceProminence: brief.faceProminence,
          textSizeRatio: brief.textSizeRatio,
          colourTemperature: brief.colourTemperature,
          contrastLevel: brief.contrastLevel,
          fontWeight: brief.fontWeight,
        },
      },
    },
  });
}

