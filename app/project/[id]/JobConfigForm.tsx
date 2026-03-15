"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type Props = {
  projectId: string;
};

const DEFAULT_PLATFORMS = [
  "youtube",
  "tiktok",
  "instagram_reels",
  "linkedin",
] as const;

const DEFAULT_OUTPUT_TYPES = [
  "transcript",
  "copy",
  "captions",
  "clips",
  "thumbnails",
  "posters",
  "edit_suggestions",
] as const;

export function JobConfigForm({ projectId }: Props) {
  const router = useRouter();

  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(
    [...DEFAULT_PLATFORMS]
  );
  const [selectedOutputTypes, setSelectedOutputTypes] = useState<string[]>(
    [...DEFAULT_OUTPUT_TYPES]
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleInArray(value: string, current: string[]): string[] {
    return current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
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
      const res = await fetch(`/api/projects/${projectId}/job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platforms: selectedPlatforms,
          outputTypes: selectedOutputTypes,
        }),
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
    <section className="mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <h2 className="text-lg font-semibold text-zinc-100">
        Configure repurposing job
      </h2>
      <p className="mt-2 text-sm text-zinc-400">
        Choose where you plan to publish and what kinds of outputs you want.
        You can refine defaults later as the pipeline grows.
      </p>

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
                  className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${
                    checked
                      ? "border-emerald-400 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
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
                    disabled={isSubmitting}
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
            Pick the types of assets to generate from this video.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {DEFAULT_OUTPUT_TYPES.map((type) => {
              const checked = selectedOutputTypes.includes(type);
              const labelMap: Record<string, string> = {
                transcript: "Transcript",
                copy: "Titles & descriptions",
                captions: "Captions (SRT)",
                clips: "Short clips",
                thumbnails: "Thumbnails",
                posters: "Posters",
                edit_suggestions: "Edit suggestions (coming soon)",
              };
              const label = labelMap[type] ?? type;
              return (
                <label
                  key={type}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    checked
                      ? "border-emerald-400 bg-emerald-500/10 text-emerald-200"
                      : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500"
                  }`}
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-emerald-500"
                    checked={checked}
                    onChange={() =>
                      setSelectedOutputTypes((current) =>
                        toggleInArray(type, current)
                      )
                    }
                    disabled={isSubmitting}
                  />
                </label>
              );
            })}
          </div>
        </div>

        {error && (
          <p className="text-sm text-red-500 dark:text-red-400">{error}</p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex items-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "Starting job…" : "Start repurposing job"}
        </button>
      </form>
    </section>
  );
}

