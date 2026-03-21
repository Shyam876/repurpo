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

type CopyPayload = {
  titles?: string[];
  descriptionLong?: string;
  descriptionShort?: string;
  tags?: string[];
  hashtags?: string[];
};

type ClipItem = {
  videoStorageKey: string;
  srtStorageKey?: string;
  hook?: string;
  platform: string;
  startTime: number;
  endTime: number;
  source?: string;
  label?: string;
  videoUrl?: string;
  srtUrl?: string;
};

type ThumbnailConcept = {
  imageStorageKey: string;
  headline: string;
  variant?: string;
  imageUrl?: string;
};

type PosterItem = {
  imageStorageKey: string;
  platform: string;
  headline: string;
  cta?: string;
  imageUrl?: string;
};

type JobOutputs = {
  transcript?: { segments: TranscriptSegment[] };
  analysis_chapters?: { chapters: ChapterItem[] };
  analysis_moments?: { moments: MomentItem[] };
  copy?: Record<string, CopyPayload>;
  captions?: { srtStorageKey?: string; srtUrl?: string };
  clips?: { clips: ClipItem[] };
  thumbnails?: { concepts: ThumbnailConcept[] };
  posters?: { posters: PosterItem[] };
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
  const [legacyProcessJobThumbnailsDisabled, setLegacyProcessJobThumbnailsDisabled] =
    useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/v1/public/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { thumbnail_legacy_process_job_disabled?: boolean } | null) => {
        if (cancelled || !data?.thumbnail_legacy_process_job_disabled) return;
        setLegacyProcessJobThumbnailsDisabled(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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
            the pipeline processes your video.{" "}
            {job.status === "queued" && (
              <span className="text-amber-400/90">
                Run <code className="rounded bg-zinc-800 px-1 text-xs">npm run worker</code> in a separate terminal to process jobs.
              </span>
            )}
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
          <dd
            className="mt-1 text-xs text-zinc-300"
            suppressHydrationWarning
          >
            {job.startedAt
              ? new Date(job.startedAt).toLocaleString()
              : "Pending"}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-zinc-500">
            Completed
          </dt>
          <dd
            className="mt-1 text-xs text-zinc-300"
            suppressHydrationWarning
          >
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
            outputs?.analysis_moments?.moments?.length ||
            (outputs?.copy && Object.keys(outputs.copy).length > 0) ||
            outputs?.captions?.srtUrl ||
            (outputs?.clips?.clips?.length ?? 0) > 0 ||
            (outputs?.thumbnails?.concepts?.length ?? 0) > 0 ||
            (outputs?.posters?.posters?.length ?? 0) > 0 ? (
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
              {outputs.copy && Object.keys(outputs.copy).length > 0 ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Copy (titles & descriptions)</h3>
                  <div className="mt-2 space-y-3">
                    {Object.entries(outputs.copy).map(([platform, copy]) => (
                      <div
                        key={platform}
                        className="rounded border border-zinc-700/80 bg-zinc-900/50 px-3 py-2"
                      >
                        <span className="text-xs font-medium uppercase text-zinc-500">
                          {platform === "instagram_reels" ? "Instagram Reels" : platform.charAt(0).toUpperCase() + platform.slice(1)}
                        </span>
                        {copy.titles?.length ? (
                          <ul className="mt-1.5 list-inside list-disc text-sm text-zinc-300">
                            {copy.titles.slice(0, 5).map((t, i) => (
                              <li key={i}>{t}</li>
                            ))}
                          </ul>
                        ) : null}
                        {copy.descriptionShort ? (
                          <p className="mt-1.5 text-sm text-zinc-400 line-clamp-2">{copy.descriptionShort}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {outputs.captions?.srtUrl ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Captions</h3>
                  <p className="mt-1.5 text-sm text-zinc-400">
                    <a
                      href={outputs.captions.srtUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-400 underline hover:text-emerald-300"
                    >
                      Download SRT (main video)
                    </a>
                  </p>
                </div>
              ) : null}
              {outputs.clips?.clips?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Clips</h3>
                  <ul className="mt-2 space-y-2 text-sm text-zinc-400">
                    {outputs.clips.clips.map((clip, i) => (
                      <li key={i} className="rounded border border-zinc-700/80 bg-zinc-900/50 px-3 py-2">
                        <span className="font-medium text-zinc-200">
                          Clip {i + 1} · {clip.platform === "instagram_reels" ? "Instagram Reels" : clip.platform.charAt(0).toUpperCase() + clip.platform.slice(1)}
                          {clip.label ? ` · ${clip.label}` : ""}
                        </span>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {formatTime(clip.startTime)} – {formatTime(clip.endTime)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {clip.videoUrl ? (
                            <a
                              href={clip.videoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-400 underline hover:text-emerald-300"
                            >
                              Video
                            </a>
                          ) : null}
                          {clip.srtUrl ? (
                            <a
                              href={clip.srtUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-400 underline hover:text-emerald-300"
                            >
                              SRT
                            </a>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {legacyProcessJobThumbnailsDisabled ? (
                <div className="rounded border border-zinc-700/80 bg-zinc-900/40 px-3 py-2 text-sm text-zinc-400">
                  <p>
                    Legacy <strong className="text-zinc-300">process-job thumbnails</strong> are disabled
                    for this deployment. Use{" "}
                    <strong className="text-zinc-300">Thumbnail v1 (Track B/C)</strong> on the project
                    page instead.
                  </p>
                  <a
                    href={`/project/${job.projectId}`}
                    className="mt-2 inline-block text-emerald-400 underline hover:text-emerald-300"
                  >
                    Open project → Thumbnail Flow (v1)
                  </a>
                </div>
              ) : outputs.thumbnails?.concepts?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Thumbnails (legacy)</h3>
                  <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {outputs.thumbnails.concepts.map((thumb, i) => (
                      <div key={i} className="rounded border border-zinc-700/80 bg-zinc-900/50 overflow-hidden">
                        {thumb.imageUrl ? (
                          <a href={thumb.imageUrl} target="_blank" rel="noopener noreferrer" className="block">
                            <img src={thumb.imageUrl} alt={thumb.headline} className="w-full aspect-video object-cover" />
                          </a>
                        ) : null}
                        <p className="p-2 text-xs text-zinc-400 line-clamp-2">{thumb.headline}</p>
                        {thumb.imageUrl ? (
                          <a href={thumb.imageUrl} target="_blank" rel="noopener noreferrer" className="block px-2 pb-2 text-xs text-emerald-400 hover:text-emerald-300">
                            Download
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {outputs.posters?.posters?.length ? (
                <div>
                  <h3 className="text-sm font-medium text-zinc-300">Posters</h3>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {outputs.posters.posters.map((poster, i) => (
                      <div key={i} className="rounded border border-zinc-700/80 bg-zinc-900/50 overflow-hidden">
                        {poster.imageUrl ? (
                          <a href={poster.imageUrl} target="_blank" rel="noopener noreferrer" className="block">
                            <img src={poster.imageUrl} alt={poster.headline} className="w-full max-h-48 object-contain bg-zinc-900" />
                          </a>
                        ) : null}
                        <div className="p-2">
                          <span className="text-xs font-medium uppercase text-zinc-500">
                            {poster.platform === "instagram_reels" ? "Instagram Reels" : poster.platform.charAt(0).toUpperCase() + poster.platform.slice(1)}
                          </span>
                          <p className="mt-0.5 text-sm text-zinc-300 line-clamp-1">{poster.headline}</p>
                          {poster.cta ? <p className="mt-0.5 text-xs text-zinc-500">{poster.cta}</p> : null}
                          {poster.imageUrl ? (
                            <a href={poster.imageUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-emerald-400 hover:text-emerald-300">
                              Download
                            </a>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-3 text-sm text-zinc-500">
              <p>No transcript or analysis outputs were saved for this job.</p>
              <p>
                <strong>Next step:</strong> Create a <strong>new job</strong> from the project page (the worker does not re-run old jobs). Before that, ensure:
              </p>
              <ul className="list-inside list-disc space-y-1 text-zinc-400">
                <li>The worker is running in another terminal: <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs">npm run worker</code></li>
                <li>When you create the new job, the <strong>Next.js terminal</strong> should log <code className="rounded bg-zinc-800 px-1 py-0.5 text-xs">Job &lt;id&gt; enqueued</code></li>
                <li>The <strong>worker terminal</strong> should then log <code className="rounded bg-zinc-800 px-1 py-0.5 text-xs">[&lt;jobId&gt;] Job received</code></li>
              </ul>
              <p>
                If the worker never logs &quot;Job received&quot;, the app and worker must use the same <code className="rounded bg-zinc-800 px-1 py-0.5 text-xs">REDIS_URL</code>. Open{" "}
                <a href="/api/debug/queue" target="_blank" rel="noopener noreferrer" className="text-emerald-400 underline hover:text-emerald-300">
                  /api/debug/queue
                </a>{" "}
                and compare <code className="rounded bg-zinc-800 px-1 py-0.5 text-xs">redisHost</code> with the worker terminal—they must match exactly.
              </p>
              <a
                href={`/project/${job.projectId}`}
                className="inline-block rounded-lg bg-zinc-700 px-3 py-1.5 text-sm font-medium text-zinc-200 hover:bg-zinc-600"
              >
                ← Back to project (create a new job)
              </a>
            </div>
          )}
        </div>
      )}

      {job.status === "failed" && (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-red-500 dark:text-red-400">
            {job.errorMessage || "Job failed. Check the worker terminal for errors (S3, FFmpeg, API keys, etc.)."}
          </p>
          {job.errorMessage?.includes("no audio") && (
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

