"use client";

import { useEffect, useState, useCallback } from "react";
import type { ThumbnailArchetype } from "@/lib/thumbnail/contracts/ThumbnailBrief";
import { THUMBNAIL_ARCHETYPES } from "@/lib/thumbnail/contracts/ThumbnailBrief";
import {
  ArchetypeTileVisual,
  COLD_START_HIGHLIGHT_ARCHETYPES,
} from "./ArchetypeTileVisual";

type ScrapeStatusPayload = {
  connection?: { lastScrapedAt: string | null; tokenStatus: string } | null;
  latest_job?: { status: string; progress: number | null; error: string | null } | null;
};

const POLL_MS = 2500;

function scrapeIsActive(latest: ScrapeStatusPayload["latest_job"]): boolean {
  if (!latest) return false;
  return latest.status === "queued" || latest.status === "scraping";
}

/**
 * Phase 6.1 cold start: when no taste model exists, archetype gallery + skip + scrape progress.
 */
export function TasteColdStartPicker() {
  const [phase, setPhase] = useState<"loading" | "skip" | "show">("loading");
  const [saving, setSaving] = useState<ThumbnailArchetype | "skip" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scrapeActive, setScrapeActive] = useState(false);
  const [scrapeProgress, setScrapeProgress] = useState<number | null>(null);

  const checkTasteAndMaybeShow = useCallback(async (): Promise<boolean> => {
    const res = await fetch("/api/v1/creator/taste-model", { cache: "no-store" });
    if (res.status === 404) return true;
    if (res.ok) {
      setPhase("skip");
      return false;
    }
    return false;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const show = await checkTasteAndMaybeShow();
      if (cancelled) return;
      if (show) setPhase("show");
      else setPhase("skip");
    })();
    return () => {
      cancelled = true;
    };
  }, [checkTasteAndMaybeShow]);

  useEffect(() => {
    if (phase !== "show") return;
    void (async () => {
      try {
        const r = await fetch("/api/v1/creator/channel/scrape-status", { cache: "no-store" });
        if (!r.ok) return;
        const data = (await r.json()) as ScrapeStatusPayload;
        setScrapeActive(scrapeIsActive(data.latest_job));
        setScrapeProgress(
          typeof data.latest_job?.progress === "number" ? data.latest_job.progress : null
        );
      } catch {
        /* ignore */
      }
    })();
  }, [phase]);

  useEffect(() => {
    if (phase !== "show") return;
    const id = window.setInterval(() => {
      void (async () => {
        const ok = await checkTasteAndMaybeShow();
        if (!ok) return;
        try {
          const r = await fetch("/api/v1/creator/channel/scrape-status", { cache: "no-store" });
          if (!r.ok) return;
          const data = (await r.json()) as ScrapeStatusPayload;
          setScrapeActive(scrapeIsActive(data.latest_job));
          setScrapeProgress(
            typeof data.latest_job?.progress === "number" ? data.latest_job.progress : null
          ); // 0–100
        } catch {
          /* ignore */
        }
      })();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [phase, checkTasteAndMaybeShow]);

  async function patchTaste(body: Record<string, unknown>) {
    const res = await fetch("/api/v1/creator/taste-model", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || "Could not save style");
    }
  }

  async function pick(archetype: ThumbnailArchetype) {
    setSaving(archetype);
    setError(null);
    try {
      await patchTaste({ archetype });
      setPhase("skip");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(null);
    }
  }

  async function skipNow() {
    setSaving("skip");
    setError(null);
    try {
      await patchTaste({ archetype: "text_dominant" });
      setPhase("skip");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(null);
    }
  }

  if (phase !== "show") return null;

  const extraArchetypes = THUMBNAIL_ARCHETYPES.filter((a) => !COLD_START_HIGHLIGHT_ARCHETYPES.includes(a));

  return (
    <div className="mt-8 rounded-lg border border-amber-900/50 bg-amber-950/20 px-4 py-4">
      <h2 className="text-sm font-medium text-amber-100">Thumbnail style (quick start)</h2>
      <p className="mt-2 text-xs text-amber-200/80">
        We don&apos;t have a style profile from your channel yet. Pick a layout that matches how you want thumbnails to
        look — or skip to use the default. Connect YouTube above for automatic analysis when your channel has videos.
      </p>

      {scrapeActive ? (
        <div className="mt-3 rounded-md border border-emerald-800/50 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200/90">
          <strong className="font-medium text-emerald-100">Analyzing channel…</strong>{" "}
          {scrapeProgress != null ? `${Math.round(scrapeProgress)}% · ` : ""}
          We&apos;ll update your taste model when the scrape finishes. You can still pick a style below to proceed
          immediately.
        </div>
      ) : null}

      {error ? (
        <p className="mt-2 text-xs text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      <p className="mt-4 text-[11px] font-medium uppercase tracking-wide text-amber-200/60">Pick one (examples)</p>
      <div className="mt-2 flex flex-wrap gap-3">
        {COLD_START_HIGHLIGHT_ARCHETYPES.map((a) => (
          <ArchetypeTileVisual
            key={a}
            archetype={a}
            onClick={() => void pick(a)}
            disabled={saving !== null}
            busy={saving === a}
          />
        ))}
      </div>

      {extraArchetypes.length > 0 ? (
        <>
          <p className="mt-4 text-[11px] font-medium uppercase tracking-wide text-amber-200/60">More layouts</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {extraArchetypes.map((a) => (
              <button
                key={a}
                type="button"
                disabled={saving !== null}
                onClick={() => void pick(a)}
                className="rounded-lg border border-amber-800/80 bg-zinc-950/60 px-3 py-2 text-left text-xs font-medium text-amber-100 hover:bg-amber-950/40 disabled:opacity-50"
              >
                {saving === a ? "Saving…" : a.replace(/_/g, " ")}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-amber-900/30 pt-4">
        <button
          type="button"
          disabled={saving !== null}
          onClick={() => void skipNow()}
          className="rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
        >
          {saving === "skip" ? "Saving…" : "Skip for now — use text_dominant default"}
        </button>
        <a href="/dashboard/settings" className="text-xs text-amber-300/90 underline hover:text-amber-200">
          Full style settings
        </a>
      </div>
    </div>
  );
}
