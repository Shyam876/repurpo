"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";

type Props = {
  projectId: string;
  initialTitle: string | null;
};

export function ProjectTitleField({ projectId, initialTitle }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveTitle = useCallback(async () => {
    const value = title.trim() || null;
    if (value === (initialTitle ?? "")) return;
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: value }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data.error as string) || "Failed to save");
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save title");
    } finally {
      setIsSaving(false);
    }
  }, [projectId, title, initialTitle, router]);

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <label
        htmlFor="project-title"
        className="mb-2 block text-sm font-medium text-zinc-300"
      >
        Project title
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="project-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          placeholder="Untitled project"
          className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500"
          disabled={isSaving}
        />
        <button
          type="button"
          onClick={saveTitle}
          disabled={isSaving}
          className="rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-60"
        >
          {isSaving ? "Saving…" : "Save"}
        </button>
      </div>
      {error && (
        <p className="mt-2 text-sm text-red-500 dark:text-red-400">{error}</p>
      )}
    </section>
  );
}
