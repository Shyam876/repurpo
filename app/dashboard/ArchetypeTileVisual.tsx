"use client";

import type { ThumbnailArchetype } from "@/lib/thumbnail/contracts/ThumbnailBrief";

const LABEL: Record<ThumbnailArchetype, string> = {
  face_forward: "Face-forward",
  text_dominant: "Text-dominant",
  split_panel: "Split panel",
  cinematic_wide: "Cinematic",
  product_focus: "Product",
  curiosity_gap: "Curiosity",
};

/** Spec Phase 6.1: five illustrated archetype examples (subset of launch set). */
export const COLD_START_HIGHLIGHT_ARCHETYPES: ThumbnailArchetype[] = [
  "text_dominant",
  "face_forward",
  "curiosity_gap",
  "split_panel",
  "cinematic_wide",
];

function Visual({ archetype }: { archetype: ThumbnailArchetype }) {
  const base = "relative h-24 w-full overflow-hidden rounded-md border border-zinc-700/80 bg-zinc-900";
  switch (archetype) {
    case "face_forward":
      return (
        <div className={base}>
          <div className="absolute inset-0 bg-gradient-to-b from-amber-900/40 to-zinc-950" />
          <div className="absolute left-1/2 top-3 h-14 w-14 -translate-x-1/2 rounded-full bg-zinc-600 ring-2 ring-amber-500/50" />
        </div>
      );
    case "text_dominant":
      return (
        <div className={base}>
          <div className="absolute inset-2 flex flex-col justify-center gap-1">
            <div className="h-3 w-full rounded bg-zinc-100" />
            <div className="h-3 w-4/5 rounded bg-zinc-300" />
            <div className="h-2 w-3/5 rounded bg-zinc-500" />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/90 to-transparent" />
        </div>
      );
    case "split_panel":
      return (
        <div className={base}>
          <div className="absolute inset-0 flex">
            <div className="h-full w-1/2 bg-gradient-to-br from-blue-900/50 to-zinc-900" />
            <div className="h-full w-1/2 bg-gradient-to-bl from-rose-900/40 to-zinc-900" />
          </div>
        </div>
      );
    case "cinematic_wide":
      return (
        <div className={base}>
          <div className="absolute inset-0 bg-gradient-to-r from-indigo-950 via-zinc-800 to-amber-950/60" />
          <div className="absolute bottom-2 left-2 right-2 h-1 rounded bg-white/20" />
        </div>
      );
    case "product_focus":
      return (
        <div className={base}>
          <div className="absolute inset-3 rounded-md bg-gradient-to-b from-zinc-600 to-zinc-800 shadow-inner" />
          <div className="absolute bottom-2 left-1/2 h-8 w-12 -translate-x-1/2 rounded-sm bg-zinc-400/80" />
        </div>
      );
    case "curiosity_gap":
      return (
        <div className={base}>
          <div className="absolute inset-0 bg-zinc-800" />
          <div className="absolute -right-4 top-2 h-16 w-16 rounded-full bg-zinc-500 blur-sm" />
          <div className="absolute left-2 top-2 text-[10px] font-bold text-amber-200">?</div>
        </div>
      );
    default:
      return <div className={base} />;
  }
}

type Props = {
  archetype: ThumbnailArchetype;
  label?: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
};

export function ArchetypeTileVisual({ archetype, label, onClick, disabled, busy }: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="group flex w-full max-w-[140px] flex-col gap-1.5 text-left transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Visual archetype={archetype} />
      <span className="text-[11px] font-medium text-amber-100/90 group-hover:text-amber-50">
        {busy ? "Saving…" : label ?? LABEL[archetype]}
      </span>
    </button>
  );
}

export { LABEL as ARCHETYPE_SHORT_LABEL };
