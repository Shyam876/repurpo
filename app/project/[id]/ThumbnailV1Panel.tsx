"use client";

import { useEffect, useMemo, useState } from "react";

type ThumbnailVariantV1 = {
  variant_id: string;
  type: string;
  preview_url: string;
  download_url: string;
  headline_text: string;
  archetype: string;
  brief_id: string;
};

type ThumbnailJobStatusResponse = {
  job_id?: string;
  id?: string;
  status: string;
  progress?: number | null;
  estimated_seconds_remaining?: number | null;
  estimatedSecondsRemaining?: number | null;
  error?: string | null;
  variants?: ThumbnailVariantV1[] | null;
};

type Props = {
  /** Project id — API `video_id` (Phase 4). */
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
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [photoUploadMessage, setPhotoUploadMessage] = useState<string | null>(null);
  const [tasteModelUi, setTasteModelUi] = useState<"loading" | "ready" | "none" | "err">("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/v1/creator/taste-model", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 404) setTasteModelUi("none");
        else if (res.ok) setTasteModelUi("ready");
        else setTasteModelUi("err");
      } catch {
        if (!cancelled) setTasteModelUi("err");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
        body: JSON.stringify({ video_id: projectId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data.error as string) || "Failed to start thumbnail generation");
      }
      const nextJobId = (data as { job_id?: string; jobId?: string }).job_id ?? (data as { jobId?: string }).jobId;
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

  async function handleUploadPhotos() {
    if (photoFiles.length === 0) {
      setPhotoUploadMessage("Select at least one photo first.");
      return;
    }
    setUploadingPhotos(true);
    setPhotoUploadMessage(null);
    try {
      let okCount = 0;
      for (const file of photoFiles) {
        const contentType = file.type || "image/jpeg";
        const startRes = await fetch("/api/v1/thumbnails/photos/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ video_id: projectId, contentType }),
        });
        const startData = await startRes.json().catch(() => ({}));
        if (!startRes.ok) {
          throw new Error((startData.error as string) || `Failed to start upload for ${file.name}`);
        }
        const uploadUrl = (startData as { uploadUrl?: string }).uploadUrl;
        const photoId = (startData as { photoId?: string }).photoId;
        if (!uploadUrl || !photoId) {
          throw new Error(`Upload init response invalid for ${file.name}`);
        }

        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Failed to upload file bytes for ${file.name}`);
        }

        const completeRes = await fetch("/api/v1/thumbnails/photos/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ photoId }),
        });
        const completeData = await completeRes.json().catch(() => ({}));
        if (!completeRes.ok) {
          throw new Error((completeData.error as string) || `Failed to finalize ${file.name}`);
        }
        okCount += 1;
      }
      setPhotoFiles([]);
      setPhotoUploadMessage(`Uploaded ${okCount} photo${okCount === 1 ? "" : "s"} successfully.`);
    } catch (e) {
      setPhotoUploadMessage(e instanceof Error ? e.message : "Photo upload failed");
    } finally {
      setUploadingPhotos(false);
    }
  }

  const variants = useMemo(() => status?.variants ?? [], [status?.variants]);

  async function openFormatDownload(variantId: string, format: "instagram" | "linkedin") {
    try {
      const res = await fetch(`/api/v1/thumbnails/${variantId}/download?format=${format}`);
      const data = (await res.json()) as { download_url?: string; downloadUrl?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Download failed");
      }
      const url = data.download_url ?? data.downloadUrl;
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setSelectionMessage(e instanceof Error ? e.message : "Download failed");
    }
  }

  const estRemaining =
    status?.estimated_seconds_remaining ?? status?.estimatedSecondsRemaining ?? null;

  return (
    <section className="mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <h2 className="text-lg font-semibold text-zinc-100">Thumbnail Flow (v1)</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Track B/C: generate, poll job status (§7.4), optional reference photos, and variant selection (updates your taste
        model). Best results when{" "}
        <strong className="font-medium text-zinc-300">Understand your video</strong> above has finished so a
        transcript exists — or after you run the main processing job from the kit below.
      </p>
      <p className="mt-2 text-xs text-zinc-500">
        Track A (style):{" "}
        {tasteModelUi === "loading"
          ? "Checking taste model…"
          : tasteModelUi === "ready"
            ? "Personal taste model loaded (from YouTube channel scrape)."
            : tasteModelUi === "none"
              ? (
                  <>
                    Optional —{" "}
                    <a href="/dashboard" className="underline hover:text-zinc-300">
                      connect YouTube
                    </a>{" "}
                    to personalize style from your channel thumbnails.
                  </>
                )
              : "Could not load taste model status."}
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

      <div className="mt-4 rounded border border-zinc-800 bg-zinc-900/40 p-3">
        <p className="text-sm font-medium text-zinc-200">Optional: Upload reference photos (Phase 2)</p>
        <p className="mt-1 text-xs text-zinc-500">
          Up to 10 JPG/PNG/WEBP photos per project. These are included in Track B scoring.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => setPhotoFiles(Array.from(e.target.files ?? []))}
            className="block text-xs text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-zinc-700 file:px-3 file:py-1 file:text-xs file:text-zinc-100 hover:file:bg-zinc-600"
          />
          <button
            type="button"
            onClick={handleUploadPhotos}
            disabled={uploadingPhotos || photoFiles.length === 0}
            className="rounded bg-zinc-700 px-3 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploadingPhotos ? "Uploading…" : `Upload photos${photoFiles.length ? ` (${photoFiles.length})` : ""}`}
          </button>
        </div>
        {photoUploadMessage ? <p className="mt-2 text-xs text-zinc-300">{photoUploadMessage}</p> : null}
      </div>

      {status ? (
        <div className="mt-3 text-sm text-zinc-300">
          <span className="font-medium">Status:</span> {status.status}
          {typeof status.progress === "number" ? ` (${status.progress}%)` : ""}
          {estRemaining != null ? ` · ~${estRemaining}s left` : ""}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
      {status?.error ? <p className="mt-3 text-sm text-red-400">{status.error}</p> : null}

      {variants.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {variants.map((v) => (
            <div key={v.variant_id} className="rounded border border-zinc-700 bg-zinc-900/50 p-2">
              {v.preview_url ? (
                <a href={v.preview_url} target="_blank" rel="noopener noreferrer" className="block">
                  <img src={v.preview_url} alt={v.headline_text ?? v.type} className="w-full aspect-video rounded object-cover" />
                </a>
              ) : (
                <div className="w-full aspect-video rounded bg-zinc-800" />
              )}
              <div className="mt-2">
                <p className="text-xs uppercase text-zinc-500">{v.type}</p>
                <p className="text-sm text-zinc-300 line-clamp-2">{v.headline_text ?? "—"}</p>
                <p className="text-xs text-zinc-500">archetype: {v.archetype}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  {v.download_url ? (
                    <a
                      href={v.download_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 hover:bg-zinc-700"
                    >
                      YouTube 1280×720
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void openFormatDownload(v.variant_id, "instagram")}
                    className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 hover:bg-zinc-700"
                  >
                    Instagram
                  </button>
                  <button
                    type="button"
                    onClick={() => void openFormatDownload(v.variant_id, "linkedin")}
                    className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 hover:bg-zinc-700"
                  >
                    LinkedIn
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectVariant(v.variant_id)}
                  className={`mt-2 rounded px-3 py-1 text-xs font-medium ${
                    selectedVariantId === v.variant_id
                      ? "bg-emerald-600 text-emerald-100"
                      : "bg-zinc-700 text-zinc-100 hover:bg-zinc-600"
                  }`}
                >
                  {selectedVariantId === v.variant_id ? "Selected" : "Select variant"}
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
