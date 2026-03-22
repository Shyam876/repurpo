import { prisma } from "@/lib/db";
import type { ThumbnailArchetype } from "@/lib/thumbnail/contracts/ThumbnailBrief";

const SELECTION_WINDOW = 10;
/** If the last N selections span this many distinct brief archetypes, treat as oscillation (Phase 6.5). */
const DISTINCT_THRESHOLD = 4;

type TasteParams = {
  learning_paused?: boolean;
  scrape_baseline_archetype?: string;
  oscillation_detected_at?: string;
  oscillation_reason?: string;
};

function asParams(json: unknown): TasteParams {
  return json && typeof json === "object" && !Array.isArray(json) ? (json as TasteParams) : {};
}

export function isLearningPausedFromParameters(parameters: unknown): boolean {
  return asParams(parameters).learning_paused === true;
}

/** Merge helper so taste `parameters` JSON keeps scrape baseline + weight maps together. */
export function mergeTasteParameters(
  existing: unknown,
  patch: Record<string, unknown> | undefined
): object {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  if (!patch) return base;
  return { ...base, ...patch };
}

/**
 * After a selection-driven taste update, evaluate whether the creator's choices are oscillating.
 * If so, pause learning and snap archetype back toward the last channel-scrape baseline.
 */
export async function detectOscillationAndMaybePause(userId: string): Promise<void> {
  const events = await prisma.thumbnailSelectionEvent.findMany({
    where: { userId, source: "user_selection" },
    orderBy: { createdAt: "desc" },
    take: SELECTION_WINDOW,
    select: {
      brief: { select: { archetype: true } },
    },
  });

  if (events.length < SELECTION_WINDOW) return;

  const archetypes = events.map((e) => e.brief.archetype as string);
  const distinct = new Set(archetypes).size;
  if (distinct < DISTINCT_THRESHOLD) return;

  const tm = await prisma.creatorTasteModel.findUnique({ where: { userId } });
  if (!tm) return;

  const p = asParams(tm.parameters);
  if (p.learning_paused === true) return;

  const baseline = (p.scrape_baseline_archetype as ThumbnailArchetype | undefined) ?? "text_dominant";

  const rawParams =
    tm.parameters && typeof tm.parameters === "object" && !Array.isArray(tm.parameters)
      ? { ...(tm.parameters as Record<string, unknown>) }
      : {};

  await prisma.creatorTasteModel.update({
    where: { userId },
    data: {
      archetype: baseline,
      archetypeConfidence: Math.min(tm.archetypeConfidence, 0.45),
      source: "channel_scrape",
      archetypeLocked: false,
      archetypeLockedAt: null,
      parameters: {
        ...rawParams,
        learning_paused: true,
        oscillation_detected_at: new Date().toISOString(),
        oscillation_reason: "distinct_archetypes_in_last_10_selections",
        oscillation_distinct_count: distinct,
      },
    },
  });

  await prisma.creatorTasteModelUpdateHistory.create({
    data: {
      userId,
      source: "user_selection",
      reason: "oscillation_pause",
      beforeParams: { archetype: tm.archetype, archetypeConfidence: tm.archetypeConfidence },
      afterParams: {
        archetype: baseline,
        learning_paused: true,
        distinctArchetypesInWindow: distinct,
      },
      observed: { window: SELECTION_WINDOW, archetypes },
    },
  });
}
