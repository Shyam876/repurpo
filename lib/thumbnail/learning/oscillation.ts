import { prisma } from "@/lib/db";

/** Blueprint §18.2: last 5 user selections, ≥3 distinct brief archetypes → `oscillationGuard`. */
const SELECTION_WINDOW = 5;
const DISTINCT_THRESHOLD = 3;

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
 * After a selection-driven taste update, detect oscillation (many distinct archetypes in a short window).
 * Sets `oscillationGuard` — archetype / archetype-confidence learning pauses until explicit archetype in settings.
 * Legacy rows may still have `parameters.learning_paused` (full pause); this path does not set that flag.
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
  if (tm.oscillationGuard) return;

  const rawParams =
    tm.parameters && typeof tm.parameters === "object" && !Array.isArray(tm.parameters)
      ? { ...(tm.parameters as Record<string, unknown>) }
      : {};

  await prisma.creatorTasteModel.update({
    where: { userId },
    data: {
      oscillationGuard: true,
      parameters: {
        ...rawParams,
        oscillation_detected_at: new Date().toISOString(),
        oscillation_reason: "distinct_archetypes_in_last_5_selections",
        oscillation_distinct_count: distinct,
      },
    },
  });

  await prisma.creatorTasteModelUpdateHistory.create({
    data: {
      userId,
      source: "user_selection",
      reason: "oscillation_guard",
      beforeParams: { archetype: tm.archetype, archetypeConfidence: tm.archetypeConfidence },
      afterParams: {
        oscillationGuard: true,
        distinctArchetypesInWindow: distinct,
      },
      observed: { window: SELECTION_WINDOW, archetypes },
    },
  });
}
