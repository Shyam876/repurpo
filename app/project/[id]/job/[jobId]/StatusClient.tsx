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

type Props = {
  initialJob: JobStatus;
};

export function StatusClient({ initialJob }: Props) {
  const router = useRouter();
  const [job, setJob] = useState<JobStatus>(initialJob);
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

      {job.status === "failed" && job.errorMessage && (
        <p className="mt-4 text-sm text-red-500 dark:text-red-400">
          {job.errorMessage}
        </p>
      )}
      {error && (
        <p className="mt-4 text-sm text-red-500 dark:text-red-400">{error}</p>
      )}
    </section>
  );
}

