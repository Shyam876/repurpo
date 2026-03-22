"use client";

import { useCallback, useEffect, useState } from "react";
import {
  THUMBNAIL_ARCHETYPES,
  THUMBNAIL_COLOUR_TEMPERATURES,
  THUMBNAIL_CONTRAST_LEVELS,
  THUMBNAIL_FONT_WEIGHTS,
  type ThumbnailArchetype,
} from "@/lib/thumbnail/contracts/ThumbnailBrief";
import { ARCHETYPE_SHORT_LABEL } from "../ArchetypeTileVisual";

type TasteModelResponse = {
  archetype: ThumbnailArchetype;
  archetype_confidence?: number;
  face_prominence?: number;
  text_size_ratio?: number;
  colour_temperature?: string;
  contrast_level?: string;
  font_weight?: string;
  font_family?: string;
  source?: string;
  archetype_locked?: boolean;
  learning_paused?: boolean;
};

export function ThumbnailStyleSettings() {
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [taste, setTaste] = useState<TasteModelResponse | null>(null);
  const [noRow, setNoRow] = useState(false);

  const [archetype, setArchetype] = useState<ThumbnailArchetype>("text_dominant");
  const [faceProminence, setFaceProminence] = useState(0.5);
  const [textSizeRatio, setTextSizeRatio] = useState(0.85);
  const [colourTemperature, setColourTemperature] = useState<(typeof THUMBNAIL_COLOUR_TEMPERATURES)[number]>("neutral");
  const [contrastLevel, setContrastLevel] = useState<(typeof THUMBNAIL_CONTRAST_LEVELS)[number]>("medium");
  const [fontWeight, setFontWeight] = useState<(typeof THUMBNAIL_FONT_WEIGHTS)[number]>("bold");

  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [rescraping, setRescraping] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rescrapeRetryAfter, setRescrapeRetryAfter] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch("/api/v1/creator/taste-model", { cache: "no-store" });
    if (res.status === 404) {
      setNoRow(true);
      setTaste(null);
      setLoadState("ready");
      return;
    }
    if (!res.ok) {
      setLoadState("error");
      return;
    }
    const body = (await res.json()) as { tasteModel: TasteModelResponse };
    const tm = body.tasteModel;
    setNoRow(false);
    setTaste(tm);
    setArchetype(tm.archetype);
    if (typeof tm.face_prominence === "number") setFaceProminence(tm.face_prominence);
    if (typeof tm.text_size_ratio === "number") setTextSizeRatio(tm.text_size_ratio);
    if (tm.colour_temperature && THUMBNAIL_COLOUR_TEMPERATURES.includes(tm.colour_temperature as "warm" | "neutral" | "cool")) {
      setColourTemperature(tm.colour_temperature as (typeof THUMBNAIL_COLOUR_TEMPERATURES)[number]);
    }
    if (tm.contrast_level && THUMBNAIL_CONTRAST_LEVELS.includes(tm.contrast_level as "low" | "medium" | "high")) {
      setContrastLevel(tm.contrast_level as (typeof THUMBNAIL_CONTRAST_LEVELS)[number]);
    }
    if (tm.font_weight && THUMBNAIL_FONT_WEIGHTS.includes(tm.font_weight as "regular" | "bold" | "black")) {
      setFontWeight(tm.font_weight as (typeof THUMBNAIL_FONT_WEIGHTS)[number]);
    }
    setLoadState("ready");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/creator/taste-model", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          archetype,
          face_prominence: faceProminence,
          text_size_ratio: textSizeRatio,
          colour_temperature: colourTemperature,
          contrast_level: contrastLevel,
          font_weight: fontWeight,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; tasteModel?: TasteModelResponse };
      if (!res.ok) throw new Error(data.error || "Save failed");
      setTaste(data.tasteModel ?? null);
      setNoRow(false);
      setMessage(
        "Preferences saved. Pinned fields stay fixed; unpinned dimensions can still learn from your thumbnail selections."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function resetTaste() {
    if (!confirm("Reset taste to your channel scrape baseline? Selection-based learning since the last scrape will be cleared.")) {
      return;
    }
    setResetting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/creator/taste-model/reset", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Reset failed");
      await load();
      setMessage("Taste reset to channel baseline.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setResetting(false);
    }
  }

  async function rescrape() {
    setRescraping(true);
    setError(null);
    setMessage(null);
    setRescrapeRetryAfter(null);
    try {
      const res = await fetch("/api/v1/creator/channel/rescrape", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        retry_after_seconds?: number;
        job_id?: string;
      };
      if (res.status === 429) {
        const sec = data.retry_after_seconds ?? 0;
        setRescrapeRetryAfter(sec);
        throw new Error(
          data.error || `Rescrape allowed once per week. Retry in ${Math.ceil(sec / 3600)}h or less.`
        );
      }
      if (!res.ok) throw new Error(data.error || "Rescrape failed");
      setMessage(`Channel rescrape queued${data.job_id ? ` (job ${data.job_id})` : ""}. Taste updates when the job completes.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Rescrape failed");
    } finally {
      setRescraping(false);
    }
  }

  if (loadState === "loading") {
    return <p className="text-sm text-zinc-500">Loading taste model…</p>;
  }
  if (loadState === "error") {
    return <p className="text-sm text-red-400">Could not load taste model.</p>;
  }

  return (
    <div className="space-y-6">
      {noRow ? (
        <p className="rounded-lg border border-amber-900/40 bg-amber-950/20 px-3 py-2 text-sm text-amber-200/90">
          No taste profile yet. Saving below will create one with <strong>manual</strong> style (
          <code className="text-xs text-amber-100">explicit_pref</code>). You can also use the quick-start picker on the{" "}
          <a href="/dashboard" className="underline hover:text-amber-50">
            dashboard
          </a>
          .
        </p>
      ) : null}

      {taste?.source === "explicit_pref" ? (
        <p className="text-sm text-zinc-400">
          <strong className="text-zinc-300">Manual preferences</strong> are active. Only the fields you saved are pinned;
          other dimensions can still update from variant selections (see API <code className="text-xs">explicit_dimensions</code>
          ).
        </p>
      ) : null}

      {taste?.learning_paused ? (
        <p className="rounded-lg border border-zinc-700 bg-zinc-900/50 px-3 py-2 text-sm text-zinc-300">
          <strong className="text-zinc-200">Learning paused</strong> — varied selections were detected. Archetype fell back
          toward your channel baseline. Use reset or rescrape to refresh; new selections won&apos;t shift the model until
          this is cleared.
        </p>
      ) : null}

      {taste?.archetype_locked ? (
        <p className="text-sm text-amber-400/90">Archetype locked from consistent recent selections.</p>
      ) : null}

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-zinc-200">Archetype</label>
          <select
            value={archetype}
            onChange={(e) => setArchetype(e.target.value as ThumbnailArchetype)}
            className="mt-1 w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
          >
            {THUMBNAIL_ARCHETYPES.map((a) => (
              <option key={a} value={a}>
                {ARCHETYPE_SHORT_LABEL[a] ?? a}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-zinc-200">
            Face prominence <span className="text-zinc-500">({faceProminence.toFixed(2)})</span>
          </label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={faceProminence}
            onChange={(e) => setFaceProminence(Number(e.target.value))}
            className="mt-1 w-full max-w-md accent-emerald-500"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-zinc-200">
            Text heaviness <span className="text-zinc-500">({textSizeRatio.toFixed(2)})</span>
          </label>
          <input
            type="range"
            min={0.5}
            max={1.5}
            step={0.05}
            value={textSizeRatio}
            onChange={(e) => setTextSizeRatio(Number(e.target.value))}
            className="mt-1 w-full max-w-md accent-emerald-500"
          />
        </div>

        <div>
          <span className="block text-sm font-medium text-zinc-200">Colour temperature</span>
          <div className="mt-2 flex flex-wrap gap-3">
            {THUMBNAIL_COLOUR_TEMPERATURES.map((c) => (
              <label key={c} className="flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
                <input
                  type="radio"
                  name="colour_temp"
                  checked={colourTemperature === c}
                  onChange={() => setColourTemperature(c)}
                  className="accent-emerald-500"
                />
                <span className="capitalize">{c}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-zinc-200">Contrast</label>
          <select
            value={contrastLevel}
            onChange={(e) => setContrastLevel(e.target.value as (typeof THUMBNAIL_CONTRAST_LEVELS)[number])}
            className="mt-1 w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
          >
            {THUMBNAIL_CONTRAST_LEVELS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-zinc-200">Font weight</label>
          <select
            value={fontWeight}
            onChange={(e) => setFontWeight(e.target.value as (typeof THUMBNAIL_FONT_WEIGHTS)[number])}
            className="mt-1 w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
          >
            {THUMBNAIL_FONT_WEIGHTS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save preferences"}
        </button>
        <button
          type="button"
          disabled={resetting || noRow}
          onClick={() => void resetTaste()}
          title={noRow ? "Nothing to reset" : undefined}
          className="rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
        >
          {resetting ? "Resetting…" : "Reset to channel baseline"}
        </button>
        <button
          type="button"
          disabled={rescraping}
          onClick={() => void rescrape()}
          className="rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
        >
          {rescraping ? "Queueing…" : "Refresh channel style (rescrape)"}
        </button>
      </div>

      {rescrapeRetryAfter != null && rescrapeRetryAfter > 0 ? (
        <p className="text-xs text-amber-300/90">
          Next rescrape allowed in ~{Math.ceil(rescrapeRetryAfter / 3600)}h or less. (Weekly cap.)
        </p>
      ) : null}

      {message ? <p className="text-sm text-emerald-400/90">{message}</p> : null}
      {error ? (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
