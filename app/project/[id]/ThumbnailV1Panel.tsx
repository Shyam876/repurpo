"use client";

import { useEffect, useMemo, useState } from "react";

type ThumbnailJobStatusResponse = {
  id: string;
  status: string;
  progress?: number | null;
  estimatedSecondsRemaining?: number | null;
  error?: string | null;
  variants?: Array<{
    id: string;
    variantType: string;
    imageUrl?: string;
    imageContrastRatio?: number | null;
    headlineText?: string;
    subText?: string | null;
  }>;
};

type Props = {
  projectId: string;
};

const POLL_INTERVAL_MS = 2000;

export function ThumbnailV1Panel({ projectId }: Props) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<ThumbnailJobStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [selectionMessage, setSelectionMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    const done = status?.status === "complete" || status?.status === "failed";
    if (done) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/thumbnails/job/${jobId}`, { cache: "no-store" });
        const data = (await res.json()) as ThumbnailJobStatusResponse;
        setStatus(data);
      } catch {
        // Ignore transient polling errors.
      }
    }, POLL_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [jobId, status?.status]);

  async function handleGenerate() {
    setLoading(true);
    setError(null);
    setSelectionMessage(null);
    setSelectedVariantId(null);
    try {
      const res = await fetch("/api/v1/thumbnails/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data.error as string) || "Failed to start thumbnail generation");
      }
      const nextJobId = (data as { jobId?: string }).jobId;
      if (!nextJobId) throw new Error("No thumbnail job id returned");
      setJobId(nextJobId);

      const first = await fetch(`/api/v1/thumbnails/job/${nextJobId}`, { cache: "no-store" });
      const firstData = (await first.json()) as ThumbnailJobStatusResponse;
      setStatus(firstData);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate thumbnails");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectVariant(variantId: string) {
    setSelectionMessage(null);
    try {
      const res = await fetch(`/api/v1/thumbnails/${variantId}/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "user_selection" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data.error as string) || "Failed to select variant");
      }
      setSelectedVariantId(variantId);
      setSelectionMessage("Selection saved. Taste model updated.");
    } catch (e) {
      setSelectionMessage(e instanceof Error ? e.message : "Variant selection failed");
    }
  }

  const variants = useMemo(() => status?.variants ?? [], [status]);

  return (
    <section className="mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <h2 className="text-lg font-semibold text-zinc-100">Thumbnail Flow (v1)</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Uses the new thumbnail endpoints: generate, poll, and variant selection learning.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleGenerate}
          disabled={loading}
          className="inline-flex items-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Starting…" : "Generate v1 thumbnails"}
        </button>
        {jobId ? <span className="text-xs text-zinc-500">job: {jobId}</span> : null}
      </div>

      {status ? (
        <div className="mt-3 text-sm text-zinc-300">
          <span className="font-medium">Status:</span> {status.status}
          {typeof status.progress === "number" ? ` (${status.progress}%)` : ""}
          {status.estimatedSecondsRemaining != null ? ` · ~${status.estimatedSecondsRemaining}s left` : ""}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
      {status?.error ? <p className="mt-3 text-sm text-red-400">{status.error}</p> : null}

      {variants.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {variants.map((v) => (
            <div key={v.id} className="rounded border border-zinc-700 bg-zinc-900/50 p-2">
              {v.imageUrl ? (
                <a href={v.imageUrl} target="_blank" rel="noopener noreferrer" className="block">
                  <img src={v.imageUrl} alt={v.headlineText ?? v.variantType} className="w-full aspect-video rounded object-cover" />
                </a>
              ) : (
                <div className="w-full aspect-video rounded bg-zinc-800" />
              )}
              <div className="mt-2">
                <p className="text-xs uppercase text-zinc-500">{v.variantType}</p>
                <p className="text-sm text-zinc-300 line-clamp-2">{v.headlineText ?? "—"}</p>
                <p className="text-xs text-zinc-500">
                  Contrast: {v.imageContrastRatio != null ? v.imageContrastRatio.toFixed(2) : "—"}
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectVariant(v.id)}
                  className={`mt-2 rounded px-3 py-1 text-xs font-medium ${
                    selectedVariantId === v.id
                      ? "bg-emerald-600 text-emerald-100"
                      : "bg-zinc-700 text-zinc-100 hover:bg-zinc-600"
                  }`}
                >
                  {selectedVariantId === v.id ? "Selected" : "Select variant"}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {selectionMessage ? <p className="mt-3 text-sm text-zinc-300">{selectionMessage}</p> : null}
    </section>
  );
}

