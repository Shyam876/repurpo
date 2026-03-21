"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Step = {
  id: string;
  step: string | null;
  stepIndex: number | null;
  status: string;
  error: string | null;
};

type PipelineSummary = {
  transcriptSegmentCount: number | null;
  language: string | null;
  chapterCount: number | null;
  momentCount: number | null;
  captionsReady: boolean;
  captionsSrtKey: string | null;
  copyTitlePreview: string | null;
  copyPlatform: string | null;
  chapterTitlesSample: string[];
  momentLabelsSample: string[];
};

type PipelinePayload = {
  id: string;
  status: string;
  currentStep: string | null;
  error: string | null;
  rootJob: { id: string; status: string; errorMessage: string | null };
  steps: Step[];
  summary?: PipelineSummary | null;
};

const STEP_LABELS: Record<string, string> = {
  ingest: "Prepare video",
  transcript: "Transcript & language",
  analysis: "Chapters & key moments",
  captions: "Captions",
  copy: "Titles & descriptions",
};

function labelForStep(step: string | null): string {
  if (!step) return "Step";
  return STEP_LABELS[step] ?? step.replace(/_/g, " ");
}

function statusVisual(status: string): { label: string; dot: string; ring: string } {
  const s = status.toLowerCase();
  if (s === "completed") {
    return { label: "Done", dot: "bg-emerald-500", ring: "ring-emerald-500/30" };
  }
  if (s === "failed") {
    return { label: "Failed", dot: "bg-red-500", ring: "ring-red-500/30" };
  }
  if (s === "queued") {
    return { label: "Queued", dot: "bg-zinc-500", ring: "ring-zinc-500/20" };
  }
  if (s === "analyzing" || s === "generating" || s === "running") {
    return { label: "Running", dot: "bg-amber-400 animate-pulse", ring: "ring-amber-400/40" };
  }
  return { label: status, dot: "bg-zinc-400", ring: "ring-zinc-400/20" };
}

function pipelineProgressPercent(
  pipelineStatus: string,
  steps: Step[]
): number {
  if (steps.length === 0) return 0;
  if (pipelineStatus === "completed") return 100;
  if (pipelineStatus === "failed") {
    const done = steps.filter((x) => x.status === "completed").length;
    return Math.round((done / steps.length) * 100);
  }
  const completed = steps.filter((s) => s.status === "completed").length;
  const running = steps.some(
    (s) =>
      s.status === "analyzing" ||
      s.status === "generating" ||
      s.status === "running"
  );
  const frac = (completed + (running ? 0.45 : 0)) / steps.length;
  return Math.min(99, Math.round(frac * 100));
}

export function ArtifactPipelineStatus({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [pipeline, setPipeline] = useState<PipelinePayload | null | undefined>(undefined);
  const [retrying, setRetrying] = useState(false);
  const refreshedAfterComplete = useRef(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/artifacts/status`);
    if (!res.ok) return;
    const data = (await res.json()) as { pipeline: PipelinePayload | null };
    setPipeline(data.pipeline);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!pipeline || pipeline.status === "completed" || pipeline.status === "failed") {
      return;
    }
    const t = setInterval(() => {
      void load();
    }, 2500);
    return () => clearInterval(t);
  }, [load, pipeline]);

  /** Unlock server-rendered sections (e.g. job config) when analysis first completes. */
  useEffect(() => {
    if (pipeline?.status === "completed" && !refreshedAfterComplete.current) {
      refreshedAfterComplete.current = true;
      router.refresh();
    }
  }, [pipeline?.status, router]);

  async function handleRetry() {
    setRetrying(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/artifacts/retry`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok) {
        console.error(data.message ?? "Retry failed");
      }
      await load();
    } finally {
      setRetrying(false);
    }
  }

  const progressPct = useMemo(() => {
    if (!pipeline) return 0;
    return pipelineProgressPercent(pipeline.status, pipeline.steps);
  }, [pipeline]);

  if (pipeline === undefined) {
    return (
      <section className="mt-8 rounded-xl border border-zinc-800 bg-zinc-950/60 p-5">
        <div className="h-2 w-full animate-pulse rounded-full bg-zinc-800" />
        <p className="mt-3 text-sm text-zinc-500">Loading video intelligence…</p>
      </section>
    );
  }

  if (!pipeline) {
    return (
      <section className="mt-8 rounded-xl border border-zinc-800 bg-zinc-950/60 p-5">
        <h2 className="text-lg font-semibold text-zinc-100">Understand your video</h2>
        <p className="mt-2 text-sm text-zinc-500">
          No analysis run yet. It starts automatically after upload when Redis is configured.
        </p>
      </section>
    );
  }

  const done = pipeline.status === "completed";
  const failed = pipeline.status === "failed";

  return (
    <section className="mt-8 overflow-hidden rounded-xl border border-zinc-800 bg-gradient-to-b from-zinc-950/80 to-zinc-950/40 p-5 shadow-lg shadow-black/20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-50">Understand your video</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Transcript, structure, captions, and copy — powered by your upload pipeline.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium capitalize ${
            done
              ? "border-emerald-700/80 bg-emerald-600/10 text-emerald-300"
              : failed
                ? "border-red-800 bg-red-950/40 text-red-300"
                : "border-amber-800/80 bg-amber-950/30 text-amber-200"
          }`}
        >
          {pipeline.status === "queued" ? "Starting…" : pipeline.status}
        </span>
      </div>

      {/* Overall progress */}
      <div className="mt-5">
        <div className="mb-1.5 flex justify-between text-xs text-zinc-500">
          <span>Overall progress</span>
          <span>{done ? "100%" : `${progressPct}%`}</span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800/80">
          <div
            className={`h-full rounded-full transition-all duration-700 ease-out ${
              failed ? "bg-red-500/80" : "bg-gradient-to-r from-amber-500 to-emerald-500"
            }`}
            style={{ width: `${failed ? Math.max(progressPct, 8) : progressPct}%` }}
          />
        </div>
      </div>

      {pipeline.error && (
        <p className="mt-4 rounded-lg border border-red-900/50 bg-red-950/30 px-3 py-2 text-sm text-red-300">
          {pipeline.error}
        </p>
      )}

      <ol className="mt-6 space-y-3">
        {pipeline.steps.map((s) => {
          const vis = statusVisual(s.status);
          const title = labelForStep(s.step);
          return (
            <li
              key={s.id}
              className="flex gap-3 rounded-lg border border-zinc-800/80 bg-zinc-900/30 px-3 py-2.5"
            >
              <span
                className={`mt-0.5 h-3 w-3 shrink-0 rounded-full ring-2 ${vis.dot} ${vis.ring}`}
                title={vis.label}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-200">{title}</span>
                  <span className="rounded-lg bg-zinc-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    {vis.label}
                  </span>
                </div>
                {s.error && <p className="mt-1 text-xs text-red-400">{s.error}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      {done && pipeline.summary && (
        <div className="mt-6 rounded-lg border border-emerald-900/40 bg-emerald-950/20 p-4">
          <h3 className="text-sm font-semibold text-emerald-200">What we extracted</h3>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            {pipeline.summary.transcriptSegmentCount != null && (
              <>
                <dt className="text-zinc-500">Transcript</dt>
                <dd className="text-zinc-200">
                  {pipeline.summary.transcriptSegmentCount} segments
                  {pipeline.summary.language ? ` · ${pipeline.summary.language}` : ""}
                </dd>
              </>
            )}
            {pipeline.summary.chapterCount != null && (
              <>
                <dt className="text-zinc-500">Chapters</dt>
                <dd className="text-zinc-200">{pipeline.summary.chapterCount} sections</dd>
              </>
            )}
            {pipeline.summary.chapterTitlesSample.length > 0 && (
              <>
                <dt className="text-zinc-500 sm:col-span-2">Chapter titles</dt>
                <dd className="text-zinc-300 sm:col-span-2">
                  <ul className="list-inside list-disc space-y-0.5 text-xs">
                    {pipeline.summary.chapterTitlesSample.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
            {pipeline.summary.momentCount != null && (
              <>
                <dt className="text-zinc-500">Highlights</dt>
                <dd className="text-zinc-200">{pipeline.summary.momentCount} moments</dd>
              </>
            )}
            {pipeline.summary.momentLabelsSample.length > 0 && (
              <>
                <dt className="text-zinc-500 sm:col-span-2">Sample moments</dt>
                <dd className="text-zinc-300 sm:col-span-2">
                  <span className="text-xs">{pipeline.summary.momentLabelsSample.join(" · ")}</span>
                </dd>
              </>
            )}
            <dt className="text-zinc-500">Captions</dt>
            <dd className="text-zinc-200">
              {pipeline.summary.captionsReady ? "SRT file ready" : "—"}
            </dd>
            {pipeline.summary.copyTitlePreview && (
              <>
                <dt className="text-zinc-500 sm:col-span-2">Title idea</dt>
                <dd className="text-zinc-100 sm:col-span-2">
                  <span className="text-sm font-medium leading-snug">
                    &ldquo;{pipeline.summary.copyTitlePreview}&rdquo;
                  </span>
                  {pipeline.summary.copyPlatform && (
                    <span className="ml-2 text-xs text-zinc-500">
                      ({pipeline.summary.copyPlatform})
                    </span>
                  )}
                </dd>
              </>
            )}
          </dl>
        </div>
      )}

      {(failed || pipeline.status === "running") && (
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying}
          className="mt-5 rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50"
        >
          {retrying ? "Retrying…" : "Retry / resume pipeline"}
        </button>
      )}
    </section>
  );
}
