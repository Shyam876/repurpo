"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type JobStatus = {
  id: string;
  projectId: string;
  status: string;
  errorMessage?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
};

type TranscriptSegment = { start: number; end: number; text: string };
type ChapterItem = { start: number; end: number; title: string; summary?: string };
type MomentItem = { start: number; end: number; type?: string; label?: string; reason?: string };

type JobOutputs = {
  transcript?: { segments: TranscriptSegment[] };
  analysis_chapters?: { chapters: ChapterItem[] };
  analysis_moments?: { moments: MomentItem[] };
};

type Props = {
  initialJob: JobStatus;
};

export function StatusClient({ initialJob }: Props) {
  const router = useRouter();
  const [job, setJob] = useState<JobStatus>(initialJob);
  const [outputs, setOutputs] = useState<JobOutputs | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (job.status === "completed" || job.status === "failed") {
      return;
    }

    setIsPolling(true);
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/jobs/${job.id}`, {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Failed to refresh job status");
        }
        const data = (await res.json()) as JobStatus;
        setJob(data);
        if (data.status === "completed" || data.status === "failed") {
          clearInterval(interval);
          setIsPolling(false);
          router.refresh();
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Something went wrong while checking job status."
        );
        clearInterval(interval);
        setIsPolling(false);
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [job.id, job.status, router]);

  useEffect(() => {
    if (job.status !== "completed") return;
    let cancelled = false;
    fetch(`/api/jobs/${job.id}/outputs`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setOutputs(data as JobOutputs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [job.id, job.status]);

  function formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  const friendlyStatus =
    job.status === "queued"
      ? "Queued"
      : job.status === "analyzing"
        ? "Analyzing"
        : job.status === "generating"
          ? "Generating"
          : job.status === "completed"
            ? "Completed"
            : job.status === "failed"
              ? "Failed"
              : job.status;

  return (
    <section className="mt-6 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Job status</h2>
          <p className="mt-1 text-sm text-zinc-400">
            This run will move from queued to analyzing and then completed as
            the pipeline processes your video.
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
            job.status === "completed"
              ? "bg-emerald-500/10 text-emerald-300 border border-emerald-400"
              : job.status === "failed"
                ? "bg-red-500/10 text-red-300 border border-red-500"
                : "bg-zinc-900 text-zinc-200 border border-zinc-600"
          }`}
        >
          {friendlyStatus}
          {isPolling && job.status !== "completed" && job.status !== "failed" && (
            <span className="ml-2 text-[10px] text-zinc-400">Updating…</span>
          )}
        </span>
      </div>

      <dl className="mt-4 grid gap-4 text-sm text-zinc-300 sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-wide text-zinc-500">
            Job ID
          </dt>
          <dd className="mt-1 truncate text-xs text-zinc-300">{job.id}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-zinc-500">
            Started
          </dt>
          <dd className="mt-1 text-xs text-zinc-300">
            {job.startedAt
              ? new Date(job.startedAt).toLocaleString()
              : "Pending"}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-zinc-500">
            Completed
          </dt>
          <dd className="mt-1 text-xs text-zinc-300">
            {job.completedAt
              ? new Date(job.completedAt).toLocaleString()
              : "Not yet"}
          </dd>
        </div>
      </dl>

      {job.status === "completed" && (
        <div className="mt-4 space-y-4">
          {outputs === null ? (
            <p className="text-sm text-zinc-500">Loading outputs…</p>
          ) : outputs?.transcript?.segments?.length ||
            outputs?.analysis_chapters?.chapters?.length ||
            outputs?.analysis_moments?.moments?.length ? (
            <>
              {outputs.transcript?.segments?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Transcript</h3>
                  <div className="mt-2 max-h-48 overflow-y-auto rounded border border-zinc-700 bg-zinc-900/50 p-3 text-sm text-zinc-300">
                    {outputs.transcript.segments.map((s, i) => (
                      <span key={i}>
                        {s.text}{" "}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              {outputs.analysis_chapters?.chapters?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Chapters</h3>
                  <ul className="mt-2 space-y-1.5 text-sm text-zinc-400">
                    {outputs.analysis_chapters.chapters.map((c, i) => (
                      <li key={i} className="rounded border border-zinc-700/80 bg-zinc-900/50 px-3 py-2">
                        <span className="font-medium text-zinc-200">{c.title}</span>
                        {c.summary ? <p className="mt-1 text-zinc-500">{c.summary}</p> : null}
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {formatTime(c.start)} – {formatTime(c.end)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {outputs.analysis_moments?.moments?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Highlight moments</h3>
                  <ul className="mt-2 space-y-1.5 text-sm text-zinc-400">
                    {outputs.analysis_moments.moments.map((m, i) => (
                      <li key={i} className="rounded border border-zinc-700/80 bg-zinc-900/50 px-3 py-2">
                        <span className="font-medium text-zinc-200">{m.label ?? m.type ?? "Moment"}</span>
                        {m.reason ? <p className="mt-1 text-zinc-500">{m.reason}</p> : null}
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {formatTime(m.start)} – {formatTime(m.end)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-zinc-500">
              No transcript or analysis outputs yet. If this job just completed, wait a moment and refresh.
            </p>
          )}
        </div>
      )}

      {job.status === "failed" && job.errorMessage && (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-red-500 dark:text-red-400">
            {job.errorMessage}
          </p>
          {job.errorMessage.includes("no audio") && (
            <p className="text-sm text-zinc-500">
              Tip: Use a video that has an audio track (e.g. voice or music). Screen recordings without sound won’t produce a transcript.
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="mt-4 text-sm text-red-500 dark:text-red-400">{error}</p>
      )}
    </section>
  );
}

