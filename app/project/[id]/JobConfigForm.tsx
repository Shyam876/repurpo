"use client";

import { FormEvent, useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  THUMBNAIL_STYLE_IDS,
  THUMBNAIL_STYLE_LABELS,
  DEFAULT_THUMBNAIL_STYLE,
  type ThumbnailStyleId,
} from "@/lib/thumbnails/styles";
import {
  OUTPUT_TYPE_IDS,
  getDependencyLabels,
  getDependencies,
  OUTPUT_LABELS,
  type OutputTypeId,
} from "@/lib/job-output-dependencies";

/** Outputs for the repurposing job after "Understand your video" — no duplicate transcript/copy/captions. */
const OUTPUT_TYPES_AFTER_INITIAL_ANALYSIS: OutputTypeId[] = [
  "clips",
  "thumbnails",
  "posters",
  "edit_suggestions",
];

type Props = {
  projectId: string;
  /** True when post-upload artifact pipeline status is `completed`. */
  initialAnalysisComplete: boolean;
};

export type ThumbnailFrameRole = "foreground" | "background" | "primary";

const DEFAULT_PLATFORMS = [
  "youtube",
  "tiktok",
  "instagram_reels",
  "linkedin",
] as const;

type CandidateFrameItem = {
  timeSeconds: number;
  sharpnessScore?: number;
  imageUrl: string | null;
};

type CandidateFramesResponse = {
  frames?: CandidateFrameItem[];
  status?: string | null;
  error?: string | null;
  progress?: number | null;
  step?: string | null;
};

const POLL_INTERVAL_MS = 2000;
const LOAD_MORE_TIMEOUT_MS = 90000;

/** Expand output types with transitive dependencies (e.g. thumbnails → copy → transcript). */
function expandOutputTypesWithDependencies(types: string[]): string[] {
  const set = new Set(types);
  let changed = true;
  while (changed) {
    changed = false;
    const snapshot = Array.from(set);
    for (const t of snapshot) {
      for (const d of getDependencies(t)) {
        if (!set.has(d)) {
          set.add(d);
          changed = true;
        }
      }
    }
  }
  return Array.from(set);
}

export function JobConfigForm({ projectId, initialAnalysisComplete }: Props) {
  const router = useRouter();

  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [selectedOutputTypes, setSelectedOutputTypes] = useState<string[]>([]);
  const [thumbnailStyle, setThumbnailStyle] =
    useState<ThumbnailStyleId>(DEFAULT_THUMBNAIL_STYLE);
  const [thumbnailFrames, setThumbnailFrames] = useState<
    { timeSeconds: number; role: ThumbnailFrameRole }[]
  >([]);
  const [candidateFrames, setCandidateFrames] = useState<CandidateFrameItem[]>([]);
  const [framesStatus, setFramesStatus] = useState<string | null>(null);
  const [framesError, setFramesError] = useState<string | null>(null);
  const [framesProgress, setFramesProgress] = useState<number | null>(null);
  const [framesStep, setFramesStep] = useState<string | null>(null);
  const [loadingFrames, setLoadingFrames] = useState(false);
  const [loadingMoreFrames, setLoadingMoreFrames] = useState(false);
  const [loadMoreMessage, setLoadMoreMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** When true, legacy processJob thumbnails are disabled server-side — hide option (Phase 4 cutover). */
  const [legacyProcessJobThumbnailsDisabled, setLegacyProcessJobThumbnailsDisabled] =
    useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/v1/public/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { thumbnail_legacy_process_job_disabled?: boolean } | null) => {
        if (cancelled || !data) return;
        if (data.thumbnail_legacy_process_job_disabled) {
          setLegacyProcessJobThumbnailsDisabled(true);
          setSelectedOutputTypes((prev) => prev.filter((t) => t !== "thumbnails"));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const wantsThumbnailsOrPosters =
    selectedOutputTypes.includes("thumbnails") ||
    selectedOutputTypes.includes("posters");

  const outputTypeChoices = (initialAnalysisComplete
    ? OUTPUT_TYPES_AFTER_INITIAL_ANALYSIS
    : [...OUTPUT_TYPE_IDS]
  ).filter((type) => !(legacyProcessJobThumbnailsDisabled && type === "thumbnails"));

  const formLocked = !initialAnalysisComplete;

  const fetchCandidateFrames = useCallback(async () => {
    if (!projectId) return null;
    const res = await fetch(`/api/projects/${projectId}/candidate-frames`);
    const data = (await res.json()) as CandidateFramesResponse;
    setCandidateFrames(Array.isArray(data.frames) ? data.frames : []);
    setFramesStatus(data.status ?? null);
    setFramesError(data.error ?? null);
    setFramesProgress(data.progress ?? null);
    setFramesStep(data.step ?? null);
    return data;
  }, [projectId]);

  useEffect(() => {
    if (!wantsThumbnailsOrPosters || !projectId || formLocked) return;
    setLoadingFrames(true);
    fetchCandidateFrames().finally(() => setLoadingFrames(false));
  }, [wantsThumbnailsOrPosters, projectId, fetchCandidateFrames, formLocked]);

  useEffect(() => {
    if (!wantsThumbnailsOrPosters || framesStatus !== "pending" || formLocked) return;
    const interval = setInterval(() => {
      fetchCandidateFrames();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [wantsThumbnailsOrPosters, framesStatus, fetchCandidateFrames, formLocked]);

  function toggleInArray(value: string, current: string[]): string[] {
    return current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
  }

  function handleOutputTypeChange(type: string) {
    setSelectedOutputTypes((current) => {
      const next = toggleInArray(type, current);
      if (next.includes(type)) {
        const depIds = getDependencies(type);
        const combined = [...next];
        depIds.forEach((id) => {
          if (!combined.includes(id)) combined.push(id);
        });
        return combined;
      }
      return next;
    });
  }

  async function handleLoadMoreFrames() {
    setLoadingMoreFrames(true);
    setLoadMoreMessage(null);
    const initialCount = candidateFrames.length;
    try {
      const res = await fetch(`/api/projects/${projectId}/prepare-frames-more`, {
        method: "POST",
      });
      const errData = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadMoreMessage((errData.error as string) || "Failed to start load more");
        return;
      }
      const deadline = Date.now() + LOAD_MORE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
        const data = await fetchCandidateFrames();
        if (data?.status === "failed") {
          setLoadMoreMessage(data.error ?? "Failed to load more frames");
          break;
        }
        if (data?.status === "ready") {
          const newCount = Array.isArray(data.frames) ? data.frames.length : 0;
          if (newCount <= initialCount) {
            setLoadMoreMessage("No additional frames available.");
          }
          break;
        }
        if (data && Array.isArray(data.frames) && data.frames.length > initialCount) {
          break;
        }
      }
    } finally {
      setLoadingMoreFrames(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (selectedPlatforms.length === 0 || selectedOutputTypes.length === 0) {
      setError(
        "Please select at least one platform and one type of output before starting the job."
      );
      return;
    }

    try {
      setIsSubmitting(true);
      const resolvedOutputTypes = expandOutputTypesWithDependencies(selectedOutputTypes);

      const body: {
        platforms: string[];
        outputTypes: string[];
        thumbnailStyle?: string;
        thumbnailFrames?: { timeSeconds: number; role: string }[];
      } = {
        platforms: selectedPlatforms,
        outputTypes: resolvedOutputTypes,
      };
      if (wantsThumbnailsOrPosters) {
        body.thumbnailStyle = thumbnailStyle;
        if (thumbnailFrames.length > 0) {
          body.thumbnailFrames = thumbnailFrames;
        }
      }
      const res = await fetch(`/api/projects/${projectId}/job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data.error as string) || "Failed to create job");
      }

      const data = (await res.json()) as { jobId: string };
      if (!data.jobId) {
        throw new Error("Job created but no jobId returned");
      }

      router.push(`/project/${projectId}/job/${data.jobId}`);
    } catch (err) {
      setIsSubmitting(false);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while creating the job."
      );
    }
  }

  return (
    <section
      className={`mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4 ${
        formLocked ? "opacity-60" : ""
      }`}
    >
      <h2 className="text-lg font-semibold text-zinc-100">
        Configure repurposing job
      </h2>
      <p className="mt-2 text-sm text-zinc-400">
        Choose where you plan to publish and what kinds of outputs you want.
        {initialAnalysisComplete
          ? " Transcript, titles, and captions from the first pass are reused automatically when needed."
          : " You can refine defaults later as the pipeline grows."}
      </p>
      {formLocked && (
        <div className="mt-4 rounded-lg border border-amber-900/50 bg-amber-950/25 px-3 py-2 text-sm text-amber-200/90">
          <strong className="font-medium">Waiting for video intelligence.</strong> Unlock this
          section after <span className="text-amber-100">Understand your video</span> finishes
          (transcript, chapters, captions, copy). If analysis failed, retry from that section
          first.
        </div>
      )}
      {legacyProcessJobThumbnailsDisabled && (
        <div className="mt-4 rounded-lg border border-zinc-700 bg-zinc-900/50 px-3 py-2 text-sm text-zinc-300">
          <strong className="font-medium text-zinc-200">Thumbnail v1 (Track B/C)</strong> — legacy
          process-job thumbnails are disabled. Use the{" "}
          <strong className="text-zinc-100">Thumbnail Flow (v1)</strong> section on this project page
          (or <code className="text-xs text-emerald-400/90">POST /api/v1/thumbnails/generate</code> with{" "}
          <code className="text-xs text-emerald-400/90">video_id</code>).
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-6">
        <div>
          <h3 className="text-sm font-medium text-zinc-200">Platforms</h3>
          <p className="mt-1 text-xs text-zinc-500">
            Select the platforms you care about for this project.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {DEFAULT_PLATFORMS.map((platform) => {
              const checked = selectedPlatforms.includes(platform);
              const label =
                platform === "instagram_reels"
                  ? "Instagram Reels"
                  : platform.charAt(0).toUpperCase() + platform.slice(1);
              return (
                <label
                  key={platform}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    formLocked
                      ? "cursor-not-allowed border-zinc-800 bg-zinc-900/50 text-zinc-500"
                      : `cursor-pointer ${
                          checked
                            ? "border-emerald-400 bg-emerald-500/10 text-emerald-300"
                            : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
                        }`
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    onChange={() =>
                      setSelectedPlatforms((current) =>
                        toggleInArray(platform, current)
                      )
                    }
                    disabled={isSubmitting || formLocked}
                  />
                  {label}
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <h3 className="text-sm font-medium text-zinc-200">Outputs</h3>
          <p className="mt-1 text-xs text-zinc-500">
            {initialAnalysisComplete
              ? "Pick clips, thumbnails, posters, or edit suggestions. Required transcript/copy/captions are pulled from your completed analysis automatically."
              : "Pick the types of assets to generate. Dependencies are auto-selected."}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {outputTypeChoices.map((type) => {
              const checked = selectedOutputTypes.includes(type);
              const label = OUTPUT_LABELS[type] ?? type;
              const depLabels = getDependencyLabels(type);
              const requiresText =
                depLabels.length > 0
                  ? initialAnalysisComplete
                    ? `Uses: ${depLabels.join(", ")} from analysis`
                    : `Requires: ${depLabels.join(", ")}`
                  : null;
              return (
                <label
                  key={type}
                  className={`flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-xs ${
                    formLocked
                      ? "cursor-not-allowed border-zinc-800 bg-zinc-900/40 text-zinc-500"
                      : `cursor-pointer ${
                          checked
                            ? "border-emerald-400 bg-emerald-500/10 text-emerald-200"
                            : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500"
                        }`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      className="h-3 w-3 accent-emerald-500"
                      checked={checked}
                      onChange={() => handleOutputTypeChange(type)}
                      disabled={isSubmitting || formLocked}
                    />
                  </div>
                  {requiresText && (
                    <span className="text-zinc-500">{requiresText}</span>
                  )}
                </label>
              );
            })}
          </div>
        </div>

        {wantsThumbnailsOrPosters && (
          <>
            <div>
              <h3 className="text-sm font-medium text-zinc-200">
                Choose frames for thumbnails & posters
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                Select up to 8 images and set each as foreground, background, or primary. Thumbnails are generated as combinations (e.g. each foreground × each background), up to 10.
              </p>
              {framesStatus === "pending" ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm text-amber-400">
                    {framesStep ?? "Preparing frames…"}
                  </p>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500 ease-out"
                      style={{
                        width: `${Math.min(100, Math.max(0, framesProgress ?? 0))}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-zinc-500">
                    {typeof framesProgress === "number" ? `${framesProgress}%` : "—"}
                  </p>
                </div>
              ) : loadingFrames ? (
                <p className="mt-3 text-sm text-zinc-500">Loading frames…</p>
              ) : framesStatus === "failed" && framesError ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm text-red-400">{framesError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setLoadMoreMessage(null);
                      setLoadingFrames(true);
                      fetchCandidateFrames().finally(() => setLoadingFrames(false));
                    }}
                    className="text-xs text-emerald-400 hover:text-emerald-300 underline"
                  >
                    Refresh
                  </button>
                </div>
              ) : candidateFrames.length === 0 ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm text-zinc-500">
                    No frames ready yet. Frames are prepared after upload.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLoadMoreMessage(null);
                      setLoadingFrames(true);
                      fetchCandidateFrames().finally(() => setLoadingFrames(false));
                    }}
                    className="text-xs text-emerald-400 hover:text-emerald-300 underline"
                  >
                    Refresh
                  </button>
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {candidateFrames.map((frame) => {
                    const selected = thumbnailFrames.find(
                      (f) => f.timeSeconds === frame.timeSeconds
                    );
                    const role = selected?.role ?? "primary";
                    return (
                      <div
                        key={frame.timeSeconds}
                        className="rounded-lg border border-zinc-700 bg-zinc-900/50 overflow-hidden"
                      >
                        {frame.imageUrl ? (
                          <img
                            src={frame.imageUrl}
                            alt={`${frame.timeSeconds}s`}
                            className="w-full aspect-video object-cover"
                          />
                        ) : (
                          <div className="w-full aspect-video bg-zinc-800 flex items-center justify-center text-zinc-500 text-xs">
                            No preview
                          </div>
                        )}
                        <div className="p-2 space-y-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={!!selected}
                              onChange={() => {
                                if (selected) {
                                  setThumbnailFrames((prev) =>
                                    prev.filter((f) => f.timeSeconds !== frame.timeSeconds)
                                  );
                                } else if (thumbnailFrames.length < 8) {
                                  setThumbnailFrames((prev) => [
                                    ...prev,
                                    { timeSeconds: frame.timeSeconds, role: "primary" },
                                  ]);
                                }
                              }}
                              disabled={
                                formLocked ||
                                isSubmitting ||
                                (!selected && thumbnailFrames.length >= 8)
                              }
                              className="rounded accent-emerald-500"
                            />
                            <span className="text-xs text-zinc-300">Use this frame</span>
                          </label>
                          {selected && (
                            <select
                              value={role}
                              onChange={(e) => {
                                const newRole = e.target.value as ThumbnailFrameRole;
                                setThumbnailFrames((prev) =>
                                  prev.map((f) =>
                                    f.timeSeconds === frame.timeSeconds
                                      ? { ...f, role: newRole }
                                      : f
                                  )
                                );
                              }}
                              disabled={formLocked || isSubmitting}
                              className="w-full rounded border border-zinc-600 bg-zinc-800 text-zinc-200 text-xs px-2 py-1"
                            >
                              <option value="primary">Primary (use alone)</option>
                              <option value="foreground">Foreground</option>
                              <option value="background">Background</option>
                            </select>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {candidateFrames.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLoadMoreMessage(null);
                      setLoadingFrames(true);
                      fetchCandidateFrames().finally(() => setLoadingFrames(false));
                    }}
                    disabled={loadingFrames || isSubmitting || formLocked}
                    className="text-xs text-zinc-400 hover:text-zinc-200 underline disabled:opacity-50"
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadMoreFrames}
                    disabled={
                      formLocked ||
                      loadingMoreFrames ||
                      loadingFrames ||
                      isSubmitting ||
                      framesStatus === "pending"
                    }
                    className="text-xs text-emerald-400 hover:text-emerald-300 underline disabled:opacity-50"
                  >
                    {loadingMoreFrames ? "Loading more…" : "Load more"}
                  </button>
                  {loadMoreMessage && (
                    <span className="text-xs text-zinc-500">{loadMoreMessage}</span>
                  )}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-sm font-medium text-zinc-200">
                Thumbnail & poster style
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                Visual style for generated thumbnails and posters.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {THUMBNAIL_STYLE_IDS.map((styleId) => {
                  const isSelected = thumbnailStyle === styleId;
                  return (
                    <label
                      key={styleId}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${
                        isSelected
                          ? "border-emerald-400 bg-emerald-500/10 text-emerald-300"
                          : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
                      }`}
                    >
                      <input
                        type="radio"
                        name="thumbnailStyle"
                        className="sr-only"
                        value={styleId}
                        checked={isSelected}
                        onChange={() => setThumbnailStyle(styleId)}
                        disabled={formLocked || isSubmitting}
                      />
                      {THUMBNAIL_STYLE_LABELS[styleId]}
                    </label>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {error && (
          <p className="text-sm text-red-500 dark:text-red-400">{error}</p>
        )}

        <button
          type="submit"
          disabled={formLocked || isSubmitting}
          className="inline-flex items-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {formLocked
            ? "Waiting for analysis…"
            : isSubmitting
              ? "Starting job…"
              : "Start repurposing job"}
        </button>
      </form>
    </section>
  );
}

