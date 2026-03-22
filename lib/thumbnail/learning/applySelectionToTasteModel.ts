import { prisma } from "@/lib/db";

import type { ThumbnailArchetype, ThumbnailVariantType } from "../contracts/ThumbnailBrief";
import {
  getExplicitDimensions,
  isLegacyFullExplicitPref,
} from "../taste/explicitDimensions";
import {
  detectOscillationAndMaybePause,
  isLearningPausedFromParameters,
  mergeTasteParameters,
} from "./oscillation";
import {
  ARCHETYPE_CONFIDENCE_MATCH_DELTA,
  ARCHETYPE_CONFIDENCE_MISMATCH_DELTA,
  ARCHETYPE_CONFIDENCE_STEP_MAX,
  getTasteEmaAlpha,
} from "./taste-ema";

export type TasteModelSelectionSource = "user_selection" | "explicit_pref";

const LOCK_CONFIDENCE = 0.95;

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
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

  const variant = await prisma.thumbnailVariant.findFirst({
    where: { id: variantId, userId },
    select: { textTemplateId: true, backgroundTemplateKey: true },
  });
  if (!variant) {
    throw new Error(`ThumbnailVariant not found for selection: ${variantId}`);
  }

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

  /** Legacy rows: explicit_pref with no per-dimension list → block all learning (migration path). */
  if (
    existingTasteModel &&
    isLegacyFullExplicitPref(existingTasteModel.source, existingTasteModel.parameters)
  ) {
    return;
  }

  if (existingTasteModel && isLearningPausedFromParameters(existingTasteModel.parameters)) {
    return;
  }

  if (!existingTasteModel) {
    const alphaInit = getTasteEmaAlpha();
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

    let initTemplateAffinity: Record<string, number> | undefined;
    let initTextTemplateAffinity: Record<string, number> | undefined;
    if (variant.backgroundTemplateKey) {
      initTemplateAffinity = emaUpdateWeights({}, variant.backgroundTemplateKey, alphaInit);
    }
    if (variant.textTemplateId) {
      initTextTemplateAffinity = emaUpdateWeights({}, variant.textTemplateId, alphaInit);
    }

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
        selectionCount: 1,
        source,
        archetypeLocked: false,
        parameters: params as any,
        ...(initTemplateAffinity ? { templateAffinity: initTemplateAffinity as object } : {}),
        ...(initTextTemplateAffinity ? { textTemplateAffinity: initTextTemplateAffinity as object } : {}),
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

    await detectOscillationAndMaybePause(userId);
    return;
  }

  const explicitDims = getExplicitDimensions(existingTasteModel.parameters);
  const lockArchetype = explicitDims.includes("archetype");
  const lockFace = explicitDims.includes("face_prominence");
  const lockText = explicitDims.includes("text_size_ratio");
  const lockColour = explicitDims.includes("colour_temperature");
  const lockContrast = explicitDims.includes("contrast_level");
  const lockFont = explicitDims.includes("font_weight");

  const alpha = getTasteEmaAlpha();
  const oscillationGuard = existingTasteModel.oscillationGuard === true;

  const observedArchetype = brief.archetype;
  const currentlyLockedArchetype = existingTasteModel.archetype;
  const currentlyLocked = existingTasteModel.archetypeLocked;
  let lockedMismatch = currentlyLocked && observedArchetype !== currentlyLockedArchetype;
  /** User-pinned archetype: still learn other dimensions even if brief archetype differs. */
  if (lockArchetype) lockedMismatch = false;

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

  if (lockArchetype) {
    nextArchetypeLocked = existingTasteModel.archetypeLocked;
    nextArchetype = existingTasteModel.archetype;
    nextConfidence = existingTasteModel.archetypeConfidence;
  } else if (!oscillationGuard) {
    if (currentlyLocked) {
      // Once locked, always keep the locked archetype; selection does not explore alternatives.
      nextArchetypeLocked = true;
      nextArchetype = existingTasteModel.archetype;
      nextConfidence = (1 - alpha) * existingTasteModel.archetypeConfidence + alpha * 1;
    } else if (allSameArchetype) {
      nextArchetypeLocked = true;
      nextArchetype = nonExplicit[0]!.brief.archetype;
      nextConfidence = LOCK_CONFIDENCE;
    } else {
      const match = existingTasteModel.archetype === observedArchetype ? 1 : 0;
      const c = existingTasteModel.archetypeConfidence;
      if (c < ARCHETYPE_CONFIDENCE_STEP_MAX) {
        nextConfidence = clamp01(
          c + (match ? ARCHETYPE_CONFIDENCE_MATCH_DELTA : -ARCHETYPE_CONFIDENCE_MISMATCH_DELTA)
        );
      } else {
        nextConfidence = (1 - alpha) * c + alpha * match;
      }
    }
  }

  let nextTemplateAffinity = (existingTasteModel.templateAffinity as CategoryWeightMap | null) ?? {};
  let nextTextTemplateAffinity = (existingTasteModel.textTemplateAffinity as CategoryWeightMap | null) ?? {};
  if (variant.backgroundTemplateKey) {
    nextTemplateAffinity = emaUpdateWeights({ ...nextTemplateAffinity }, variant.backgroundTemplateKey, alpha);
  }
  if (variant.textTemplateId) {
    nextTextTemplateAffinity = emaUpdateWeights({ ...nextTextTemplateAffinity }, variant.textTemplateId, alpha);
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

  if (!lockedMismatch) {
    if (!lockFace && brief.faceProminence != null) {
      const oldVal = nextFaceProminence ?? brief.faceProminence;
      nextFaceProminence = (1 - alpha) * oldVal + alpha * brief.faceProminence;
    }
    if (!lockText && brief.textSizeRatio != null) {
      const oldVal = nextTextSizeRatio ?? brief.textSizeRatio;
      nextTextSizeRatio = (1 - alpha) * oldVal + alpha * brief.textSizeRatio;
    }

    // Categorical fields: deterministic EMA-like weights (stored in parameters JSON).
    const paramsNext: TasteModelLearningParams = { ...learningParams };

    if (!lockColour && brief.colourTemperature != null) {
      paramsNext.colour_temperature_weights = emaUpdateWeights(
        paramsNext.colour_temperature_weights ?? {},
        brief.colourTemperature,
        alpha
      );
      nextColourTemperature = argMaxDeterministic(paramsNext.colour_temperature_weights ?? {}) ?? nextColourTemperature;
    }

    if (!lockContrast && brief.contrastLevel != null) {
      paramsNext.contrast_level_weights = emaUpdateWeights(
        paramsNext.contrast_level_weights ?? {},
        brief.contrastLevel,
        alpha
      );
      nextContrastLevel = argMaxDeterministic(paramsNext.contrast_level_weights ?? {}) ?? nextContrastLevel;
    }

    if (!lockFont && brief.fontWeight != null) {
      paramsNext.font_weight_weights = emaUpdateWeights(
        paramsNext.font_weight_weights ?? {},
        brief.fontWeight,
        alpha
      );
      nextFontWeight = argMaxDeterministic(paramsNext.font_weight_weights ?? {}) ?? nextFontWeight;
    }

    paramsNextToPersist = paramsNext;
  }

  const keepExplicitPrefSource =
    existingTasteModel.source === "explicit_pref" && explicitDims.length > 0;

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
      source: keepExplicitPrefSource ? "explicit_pref" : source,
      archetypeLocked: nextArchetypeLocked,
      archetypeLockedAt: nextArchetypeLocked ? existingTasteModel.archetypeLockedAt ?? new Date() : null,
      selectionCount: { increment: 1 },
      templateAffinity: nextTemplateAffinity as object,
      textTemplateAffinity: nextTextTemplateAffinity as object,
      parameters: mergeTasteParameters(
        existingTasteModel.parameters,
        paramsNextToPersist as Record<string, unknown> | undefined
      ),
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

  await detectOscillationAndMaybePause(userId);
}

