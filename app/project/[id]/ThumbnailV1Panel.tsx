"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ThumbnailVariantV1 = {
  variant_id: string;
  type: string;
  preview_url: string;
  download_url: string;
  headline_text: string;
  sub_text?: string;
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

type VideoThumbnailsBootstrap = {
  video_id: string;
  job_id: string | null;
  brief_id: string | null;
  selected_variant_id: string | null;
  completed_generation_count: number;
  generations_remaining: number;
  active_job: {
    id: string;
    status: string;
    progress: number | null;
    estimatedSecondsRemaining: number | null;
    error: string | null;
  } | null;
  variants: ThumbnailVariantV1[];
};

type Props = {
  /** Project id — API `video_id` (Phase 4). */
  projectId: string;
};

type ThumbnailAssetsResponse = {
  video_id: string;
  frames: Array<{
    frame_id: string;
    timestamp_ms: number;
    preview_url: string;
    disqualified?: boolean;
  }>;
  uploaded_photos: Array<{ photo_id: string; preview_url: string }>;
  suggested_foreground_id: string | null;
  suggested_background_id: string | null;
};

function assetKeyFrame(id: string): string {
  return `frame:${id}`;
}

function assetKeyPhoto(id: string): string {
  return `photo:${id}`;
}

function parseAssetKey(key: string | null): {
  asset_id: string;
  asset_type: "frame" | "photo";
} | null {
  if (!key) return null;
  if (key.startsWith("frame:")) {
    return { asset_id: key.slice(6), asset_type: "frame" };
  }
  if (key.startsWith("photo:")) {
    return { asset_id: key.slice(6), asset_type: "photo" };
  }
  return null;
}

const POLL_INTERVAL_MS = 2000;

const VARIANT_TYPE_LABEL: Record<string, string> = {
  safe: "Safe",
  bold: "Bold",
  curiosity_gap: "Curiosity",
  minimal: "Minimal",
};

const VARIANT_ORDER = ["safe", "bold", "curiosity_gap", "minimal"] as const;

const STATUS_USER_LABEL: Record<string, string> = {
  queued: "Queued",
  extracting_frames: "Extracting frames",
  scoring: "Scoring frames",
  generating_brief: "Writing strategy brief",
  composing: "Composing thumbnails",
  complete: "Complete",
  failed: "Failed",
};

function sortVariantsForGrid(list: ThumbnailVariantV1[]): ThumbnailVariantV1[] {
  return [...list].sort((a, b) => {
    const ia = VARIANT_ORDER.indexOf(a.type as (typeof VARIANT_ORDER)[number]);
    const ib = VARIANT_ORDER.indexOf(b.type as (typeof VARIANT_ORDER)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function labelForStatus(status: string): string {
  return STATUS_USER_LABEL[status] ?? status;
}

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
  const [tasteArchetypeLocked, setTasteArchetypeLocked] = useState(false);
  const [tasteLearningPaused, setTasteLearningPaused] = useState(false);
  const [tasteSource, setTasteSource] = useState<string | undefined>(undefined);

  const [generationsRemaining, setGenerationsRemaining] = useState<number | null>(null);
  const [bootstrapLoaded, setBootstrapLoaded] = useState(false);

  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [headlineDraft, setHeadlineDraft] = useState("");
  const [subDraft, setSubDraft] = useState("");
  const [savingText, setSavingText] = useState(false);

  const [downloadTab, setDownloadTab] = useState<Record<string, "youtube" | "instagram" | "linkedin">>({});

  const [hybridUiEnabled, setHybridUiEnabled] = useState(false);
  const [assetsPayload, setAssetsPayload] = useState<ThumbnailAssetsResponse | null>(null);
  const [assetsState, setAssetsState] = useState<"idle" | "loading" | "ready" | "err">("idle");
  const [primaryAssetKey, setPrimaryAssetKey] = useState<string | null>(null);
  const [secondaryAssetKey, setSecondaryAssetKey] = useState<string | null>(null);
  const [backgroundAssetKey, setBackgroundAssetKey] = useState<string | null>(null);

  const briefIdRef = useRef<string | null>(null);
  const selectedRef = useRef(false);
  const abandonSentRef = useRef(false);

  const refreshBootstrap = useCallback(async () => {
    const res = await fetch(`/api/v1/thumbnails/video/${projectId}`, { cache: "no-store" });
    const data = (await res.json()) as VideoThumbnailsBootstrap & { error?: string };
    if (!res.ok) return;
    setGenerationsRemaining(data.generations_remaining ?? 0);
    if (data.selected_variant_id) {
      setSelectedVariantId(data.selected_variant_id);
    }
    if (data.variants?.length && data.brief_id) {
      briefIdRef.current = data.brief_id;
    }
    return data;
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cfg = await fetch("/api/v1/public/config", { cache: "no-store" });
        if (cfg.ok) {
          const c = (await cfg.json()) as { thumbnail_hybrid_enabled?: boolean };
          if (!cancelled) setHybridUiEnabled(Boolean(c.thumbnail_hybrid_enabled));
        }
      } catch {
        if (!cancelled) setHybridUiEnabled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hybridUiEnabled) return;
    let cancelled = false;
    void (async () => {
      setAssetsState("loading");
      try {
        const res = await fetch(`/api/v1/thumbnails/assets/${projectId}`, { cache: "no-store" });
        const data = (await res.json()) as ThumbnailAssetsResponse & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setAssetsState("err");
          return;
        }
        setAssetsPayload(data);
        const eligibleFrames = data.frames.filter((f) => !f.disqualified);
        const firstFrame = eligibleFrames[0] ?? data.frames[0];
        const primaryFrameId = data.suggested_foreground_id ?? firstFrame?.frame_id ?? null;
        const altFrame =
          eligibleFrames.find((f) => f.frame_id !== primaryFrameId) ??
          data.frames.find((f) => f.frame_id !== primaryFrameId) ??
          null;
        const defaultPrimary =
          primaryFrameId != null
            ? assetKeyFrame(primaryFrameId)
            : data.uploaded_photos[0]
              ? assetKeyPhoto(data.uploaded_photos[0].photo_id)
              : null;
        let defaultSecondary: string | null = null;
        if (
          data.suggested_background_id &&
          data.suggested_background_id !== primaryFrameId
        ) {
          defaultSecondary = assetKeyFrame(data.suggested_background_id);
        } else if (altFrame) {
          defaultSecondary = assetKeyFrame(altFrame.frame_id);
        } else if (data.uploaded_photos[1]) {
          defaultSecondary = assetKeyPhoto(data.uploaded_photos[1].photo_id);
        } else {
          defaultSecondary = defaultPrimary;
        }
        setPrimaryAssetKey(defaultPrimary);
        setSecondaryAssetKey(defaultSecondary);
        setBackgroundAssetKey(
          data.suggested_background_id ? assetKeyFrame(data.suggested_background_id) : null
        );
        setAssetsState("ready");
      } catch {
        if (!cancelled) setAssetsState("err");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hybridUiEnabled, projectId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/v1/creator/taste-model", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 404) setTasteModelUi("none");
        else if (res.ok) {
          const body = (await res.json()) as {
            tasteModel?: { archetype_locked?: boolean; source?: string; learning_paused?: boolean };
          };
          setTasteModelUi("ready");
          setTasteArchetypeLocked(Boolean(body.tasteModel?.archetype_locked));
          setTasteLearningPaused(Boolean(body.tasteModel?.learning_paused));
          setTasteSource(body.tasteModel?.source);
        } else setTasteModelUi("err");
      } catch {
        if (!cancelled) setTasteModelUi("err");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/thumbnails/video/${projectId}`, { cache: "no-store" });
        const data = (await res.json()) as VideoThumbnailsBootstrap & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setBootstrapLoaded(true);
          return;
        }
        setGenerationsRemaining(data.generations_remaining ?? 0);
        if (data.selected_variant_id) setSelectedVariantId(data.selected_variant_id);

        if (data.active_job) {
          setJobId(data.active_job.id);
          briefIdRef.current = null;
          setStatus({
            job_id: data.active_job.id,
            status: data.active_job.status,
            progress: data.active_job.progress ?? 0,
            estimated_seconds_remaining: data.active_job.estimatedSecondsRemaining,
            error: data.active_job.error,
            variants: null,
          });
        } else if (data.variants?.length && data.brief_id) {
          briefIdRef.current = data.brief_id;
          setJobId(data.job_id);
          setStatus({
            job_id: data.job_id ?? undefined,
            status: "complete",
            progress: 100,
            estimated_seconds_remaining: 0,
            error: null,
            variants: data.variants,
          });
        }
      } finally {
        if (!cancelled) setBootstrapLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    selectedRef.current = selectedVariantId != null;
  }, [selectedVariantId]);

  useEffect(() => {
    const v = status?.variants;
    if (v?.length) {
      const bid = v[0]?.brief_id;
      if (bid) briefIdRef.current = bid;
    }
  }, [status?.variants]);

  const fireAbandonIfNeeded = useCallback(() => {
    const bid = briefIdRef.current;
    if (!bid || selectedRef.current || abandonSentRef.current) return;
    abandonSentRef.current = true;
    void fetch("/api/v1/thumbnails/selection/abandon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ briefId: bid }),
      keepalive: true,
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    return () => {
      fireAbandonIfNeeded();
    };
  }, [fireAbandonIfNeeded]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") fireAbandonIfNeeded();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [fireAbandonIfNeeded]);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    const intervalIdRef: { id: ReturnType<typeof setInterval> | undefined } = { id: undefined };

    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/thumbnails/job/${jobId}`, { cache: "no-store" });
        const data = (await res.json()) as ThumbnailJobStatusResponse;
        if (cancelled) return;
        setStatus(data);
        if (data.status === "complete") {
          void refreshBootstrap();
        }
        if (data.status === "complete" || data.status === "failed") {
          if (intervalIdRef.id !== undefined) {
            clearInterval(intervalIdRef.id);
            intervalIdRef.id = undefined;
          }
        }
      } catch {
        // Transient polling errors — ignore.
      }
    };

    intervalIdRef.id = setInterval(() => void poll(), POLL_INTERVAL_MS);
    void poll();

    return () => {
      cancelled = true;
      if (intervalIdRef.id !== undefined) clearInterval(intervalIdRef.id);
    };
  }, [jobId, refreshBootstrap]);

  async function startGeneration() {
    setLoading(true);
    setError(null);
    setSelectionMessage(null);
    try {
      let body: Record<string, unknown> = { video_id: projectId };
      if (hybridUiEnabled) {
        const primary = parseAssetKey(primaryAssetKey);
        if (!primary) {
          setError("Choose a primary subject (frame or photo) for hybrid generation.");
          setLoading(false);
          return;
        }
        const foreground_assets: Array<{
          asset_id: string;
          asset_type: "frame" | "photo";
          role: "primary_subject" | "secondary_subject";
        }> = [{ ...primary, role: "primary_subject" }];
        const secondary = parseAssetKey(secondaryAssetKey);
        if (
          secondary &&
          (secondary.asset_id !== primary.asset_id || secondary.asset_type !== primary.asset_type)
        ) {
          foreground_assets.push({ ...secondary, role: "secondary_subject" });
        }
        const bg = parseAssetKey(backgroundAssetKey);
        body = {
          video_id: projectId,
          foreground_assets,
          ...(bg ? { background_source_id: bg.asset_id } : {}),
        };
      }
      const res = await fetch("/api/v1/thumbnails/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const existingId =
          (data as { job_id?: string; jobId?: string }).job_id ??
          (data as { jobId?: string }).jobId;
        if (existingId) {
          setJobId(existingId);
          setStatus({
            job_id: existingId,
            status: "queued",
            progress: 0,
            variants: null,
          });
          setSelectionMessage("A job was already running — showing its status.");
          return;
        }
      }
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || "Failed to start thumbnail generation");
      }
      const nextJobId =
        (data as { job_id?: string }).job_id ?? (data as { jobId?: string }).jobId;
      if (!nextJobId) throw new Error("No thumbnail job id returned");
      setJobId(nextJobId);
      setSelectedVariantId(null);

      const first = await fetch(`/api/v1/thumbnails/job/${nextJobId}`, { cache: "no-store" });
      const firstData = (await first.json()) as ThumbnailJobStatusResponse;
      setStatus(firstData);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate thumbnails");
    } finally {
      setLoading(false);
    }
  }

  function handleSelectVariant(variantId: string) {
    setSelectionMessage(null);
    void (async () => {
      try {
        const res = await fetch(`/api/v1/thumbnails/${variantId}/select`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: "user_selection" }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error((data as { error?: string }).error || "Failed to select variant");
        }
        setSelectedVariantId(variantId);
        setSelectionMessage("Style preferences updated.");
        void fetch("/api/v1/creator/taste-model", { cache: "no-store" })
          .then((r) => r.json())
          .then((body: { tasteModel?: { archetype_locked?: boolean; learning_paused?: boolean } }) => {
            setTasteArchetypeLocked(Boolean(body?.tasteModel?.archetype_locked));
            setTasteLearningPaused(Boolean(body?.tasteModel?.learning_paused));
          })
          .catch(() => undefined);
      } catch (e) {
        setSelectionMessage(e instanceof Error ? e.message : "Variant selection failed");
      }
    })();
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
          throw new Error((startData as { error?: string }).error || `Failed to start upload for ${file.name}`);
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
          throw new Error((completeData as { error?: string }).error || `Failed to finalize ${file.name}`);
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

  async function openFormatDownload(variantId: string, format: "youtube" | "instagram" | "linkedin") {
    try {
      if (format === "youtube") {
        const v = variantsSorted.find((x) => x.variant_id === variantId);
        if (v?.download_url) {
          window.open(v.download_url, "_blank", "noopener,noreferrer");
          return;
        }
      }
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

  function startEdit(v: ThumbnailVariantV1) {
    setEditingVariantId(v.variant_id);
    setHeadlineDraft(v.headline_text ?? "");
    setSubDraft(v.sub_text ?? "");
  }

  async function saveEdit(variantId: string) {
    const head = headlineDraft.trim();
    if (!head) {
      setSelectionMessage("Headline cannot be empty.");
      return;
    }
    setSavingText(true);
    setSelectionMessage(null);
    try {
      const res = await fetch(`/api/v1/thumbnails/${variantId}/text`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          headlineText: head,
          subText: subDraft.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || "Could not update text");
      }
      setEditingVariantId(null);
      await refreshBootstrap();
      if (jobId) {
        const jr = await fetch(`/api/v1/thumbnails/job/${jobId}`, { cache: "no-store" });
        if (jr.ok) {
          setStatus((await jr.json()) as ThumbnailJobStatusResponse);
        }
      } else {
        const r = await fetch(`/api/v1/thumbnails/video/${projectId}`, { cache: "no-store" });
        if (r.ok) {
          const d = (await r.json()) as VideoThumbnailsBootstrap;
          if (d.variants?.length) {
            setJobId(d.job_id);
            setStatus({
              job_id: d.job_id ?? undefined,
              status: "complete",
              variants: d.variants,
              progress: 100,
              estimated_seconds_remaining: 0,
              error: null,
            });
            setGenerationsRemaining(d.generations_remaining);
          }
        }
      }
      setSelectionMessage("Text updated — thumbnails re-rendered.");
    } catch (e) {
      setSelectionMessage(e instanceof Error ? e.message : "Text update failed");
    } finally {
      setSavingText(false);
    }
  }

  const variants = useMemo(() => status?.variants ?? [], [status?.variants]);
  const variantsSorted = useMemo(() => sortVariantsForGrid(variants), [variants]);

  const estRemaining =
    status?.estimated_seconds_remaining ?? status?.estimatedSecondsRemaining ?? null;

  const jobInProgress = Boolean(
    jobId && status && status.status !== "complete" && status.status !== "failed"
  );

  const showGrid =
    status?.status === "complete" &&
    variantsSorted.length > 0 &&
    !jobInProgress;

  const primaryActionLabel =
    generationsRemaining === null
      ? "Generate thumbnails"
      : generationsRemaining >= 4
        ? "Generate thumbnails"
        : generationsRemaining > 0
          ? `Regenerate (${generationsRemaining} left)`
          : "Generation limit reached";

  const primaryDisabled =
    loading ||
    generationsRemaining === 0 ||
    jobInProgress ||
    (hybridUiEnabled && (assetsState !== "ready" || !primaryAssetKey));

  return (
    <section className="mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <h2 className="text-lg font-semibold text-zinc-100">Thumbnail Flow (v1)</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Track B/C: generate, poll job status (§7.4), optional reference photos, then pick a variant (updates your taste
        model). Best results when{" "}
        <strong className="font-medium text-zinc-300">Understand your video</strong> has finished so a transcript
        exists — or after you run the main processing job from the kit below.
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
                    or set{" "}
                    <a href="/dashboard/settings" className="underline hover:text-zinc-300">
                      manual style
                    </a>{" "}
                    to personalize thumbnails.
                  </>
                )
              : "Could not load taste model status."}
      </p>
      {tasteArchetypeLocked ? (
        <p className="mt-2 text-xs text-amber-400/90">
          Your thumbnail archetype is locked from recent consistent selections — new sets stay on-brand.
        </p>
      ) : null}
      {tasteLearningPaused ? (
        <p className="mt-2 text-xs text-zinc-500">
          Selection-based learning is paused (varied picks detected). Archetype fell back toward your channel
          baseline; new selections won&apos;t shift the model until you{" "}
          <a href="/dashboard/settings" className="underline hover:text-zinc-300">
            reset taste
          </a>{" "}
          or rescrape.
        </p>
      ) : null}
      {tasteSource === "explicit_pref" ? (
        <p className="mt-2 text-xs text-zinc-500">
          Manual style pins are active for some fields — only unpinned dimensions update when you select variants (
          <a href="/dashboard/settings" className="underline hover:text-zinc-300">
            settings
          </a>
          ).
        </p>
      ) : null}

      {hybridUiEnabled ? (
        <div className="mt-4 rounded border border-zinc-800 bg-zinc-900/40 p-3">
          <p className="text-sm font-medium text-zinc-200">Hybrid pipeline — foreground & background sources</p>
          <p className="mt-1 text-xs text-zinc-500">
            These map to <code className="text-zinc-400">POST /api/v1/thumbnails/generate</code> with{" "}
            <code className="text-zinc-400">foreground_assets</code> (and optional background for Flux).
          </p>
          {assetsState === "loading" ? (
            <p className="mt-2 text-xs text-zinc-500">Loading frames and photos…</p>
          ) : assetsState === "err" ? (
            <p className="mt-2 text-xs text-amber-400/90">
              Could not load assets. Fix the error and refresh, or disable hybrid in server config.
            </p>
          ) : assetsPayload ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-xs text-zinc-500">
                Primary subject
                <select
                  value={primaryAssetKey ?? ""}
                  onChange={(e) => setPrimaryAssetKey(e.target.value || null)}
                  className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
                >
                  <option value="">— Select —</option>
                  {assetsPayload.frames.map((f) => (
                    <option key={f.frame_id} value={assetKeyFrame(f.frame_id)}>
                      Frame @ {(f.timestamp_ms / 1000).toFixed(1)}s
                      {f.disqualified ? " (low score)" : ""}
                    </option>
                  ))}
                  {assetsPayload.uploaded_photos.map((p) => (
                    <option key={p.photo_id} value={assetKeyPhoto(p.photo_id)}>
                      Uploaded photo {p.photo_id.slice(0, 8)}…
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-zinc-500">
                Secondary subject (optional)
                <select
                  value={secondaryAssetKey ?? ""}
                  onChange={(e) => setSecondaryAssetKey(e.target.value || null)}
                  className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
                >
                  <option value="">— Same as primary —</option>
                  {assetsPayload.frames.map((f) => (
                    <option key={`sec-${f.frame_id}`} value={assetKeyFrame(f.frame_id)}>
                      Frame @ {(f.timestamp_ms / 1000).toFixed(1)}s
                    </option>
                  ))}
                  {assetsPayload.uploaded_photos.map((p) => (
                    <option key={`sec-${p.photo_id}`} value={assetKeyPhoto(p.photo_id)}>
                      Uploaded photo {p.photo_id.slice(0, 8)}…
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-zinc-500 sm:col-span-2">
                Background source for Flux (optional)
                <select
                  value={backgroundAssetKey ?? ""}
                  onChange={(e) => setBackgroundAssetKey(e.target.value || null)}
                  className="mt-1 w-full max-w-md rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
                >
                  <option value="">— Auto —</option>
                  {assetsPayload.frames.map((f) => (
                    <option key={`bg-${f.frame_id}`} value={assetKeyFrame(f.frame_id)}>
                      Frame @ {(f.timestamp_ms / 1000).toFixed(1)}s
                    </option>
                  ))}
                  {assetsPayload.uploaded_photos.map((p) => (
                    <option key={`bg-${p.photo_id}`} value={assetKeyPhoto(p.photo_id)}>
                      Uploaded photo {p.photo_id.slice(0, 8)}…
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void startGeneration()}
          disabled={primaryDisabled}
          title={
            jobInProgress
              ? "Wait for the current job to finish"
              : generationsRemaining === 0
                ? "Maximum generations for this video (1 + 3 regenerates). Edit text on a variant instead."
                : undefined
          }
          className="inline-flex items-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Starting…" : primaryActionLabel}
        </button>
        {jobId ? <span className="text-xs text-zinc-500">job: {jobId}</span> : null}
        {bootstrapLoaded && generationsRemaining !== null ? (
          <span className="text-xs text-zinc-500">
            {generationsRemaining > 0
              ? `Up to ${generationsRemaining} generation${generationsRemaining === 1 ? "" : "s"} left (1 initial + 3 regenerates max).`
              : "No generation slots left for this video."}
          </span>
        ) : null}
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
            onClick={() => void handleUploadPhotos()}
            disabled={uploadingPhotos || photoFiles.length === 0}
            className="rounded bg-zinc-700 px-3 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploadingPhotos ? "Uploading…" : `Upload photos${photoFiles.length ? ` (${photoFiles.length})` : ""}`}
          </button>
        </div>
        {photoUploadMessage ? <p className="mt-2 text-xs text-zinc-300">{photoUploadMessage}</p> : null}
      </div>

      {status && (jobInProgress || status.status === "failed") ? (
        <div className="mt-4 rounded border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-sm font-medium text-zinc-200">{labelForStatus(status.status)}</p>
          {typeof status.progress === "number" ? (
            <div className="mt-2 h-2 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-emerald-500/90 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, status.progress))}%` }}
              />
            </div>
          ) : null}
          <p className="mt-2 text-xs text-zinc-400">
            {typeof status.progress === "number" ? `${status.progress}%` : ""}
            {estRemaining != null && estRemaining > 0 ? ` · about ${estRemaining}s remaining` : ""}
          </p>
          {status.status === "failed" && status.error ? (
            <p className="mt-2 text-sm text-red-400">{status.error}</p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}

      {showGrid ? (
        <div className="mt-6 space-y-6">
          <p className="text-sm text-zinc-400">
            Pick one variant (single click). Headline reflects on-thumbnail text; edit to re-render without a full AI
            regen.
          </p>
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-6 xl:grid-cols-2">
            {variantsSorted.map((v) => {
              const label = VARIANT_TYPE_LABEL[v.type] ?? v.type;
              const tab: "youtube" | "instagram" | "linkedin" =
                downloadTab[v.variant_id] ?? "youtube";
              return (
                <div
                  key={v.variant_id}
                  className="min-w-0 w-full min-[1280px]:min-w-[580px] rounded-xl border border-zinc-700 bg-zinc-900/50 p-3 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-emerald-400/90">{label}</span>
                    <span className="truncate text-xs text-zinc-500">{v.archetype}</span>
                  </div>
                  {v.preview_url ? (
                    <button
                      type="button"
                      className="mt-2 block w-full overflow-hidden rounded-lg border border-zinc-800 bg-black/40 text-left ring-offset-2 ring-offset-zinc-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/80"
                      onClick={() => handleSelectVariant(v.variant_id)}
                      title="Select this variant"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- same-origin /api preview */}
                      <img
                        src={v.preview_url}
                        alt={v.headline_text ?? label}
                        className="aspect-video w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="mt-2 aspect-video w-full rounded-lg bg-zinc-800" />
                  )}

                  <div className="mt-3 space-y-1">
                    <p className="text-sm font-medium leading-snug text-zinc-100">{v.headline_text ?? "—"}</p>
                    {v.sub_text ? <p className="text-xs text-zinc-500">{v.sub_text}</p> : null}
                  </div>

                  {editingVariantId === v.variant_id ? (
                    <div className="mt-3 space-y-2 rounded border border-zinc-700 bg-zinc-950/80 p-3">
                      <label className="block text-xs text-zinc-500">
                        Headline
                        <input
                          value={headlineDraft}
                          onChange={(e) => setHeadlineDraft(e.target.value)}
                          className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
                        />
                      </label>
                      <label className="block text-xs text-zinc-500">
                        Sub text (optional)
                        <input
                          value={subDraft}
                          onChange={(e) => setSubDraft(e.target.value)}
                          className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={savingText}
                          onClick={() => void saveEdit(v.variant_id)}
                          className="rounded bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          {savingText ? "Saving…" : "Save & re-render"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingVariantId(null)}
                          className="rounded bg-zinc-800 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startEdit(v)}
                      className="mt-2 text-xs font-medium text-emerald-400/90 hover:text-emerald-300"
                    >
                      Edit text
                    </button>
                  )}

                  <div className="mt-4 border-t border-zinc-800 pt-3">
                    <p className="text-xs font-medium text-zinc-500">Download</p>
                    <div className="mt-2 flex flex-wrap gap-1 border-b border-zinc-800 pb-2">
                      {(
                        [
                          ["youtube", "YouTube 1280×720"],
                          ["instagram", "Instagram 1080×1080"],
                          ["linkedin", "LinkedIn 1200×628"],
                        ] as const
                      ).map(([key, name]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setDownloadTab((prev) => ({ ...prev, [v.variant_id]: key }))
                          }
                          className={`rounded-t px-2 py-1 text-xs font-medium ${
                            tab === key
                              ? "bg-zinc-800 text-zinc-100"
                              : "text-zinc-500 hover:text-zinc-300"
                          }`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void openFormatDownload(v.variant_id, tab)}
                      className="mt-2 w-full rounded-lg bg-zinc-800 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
                    >
                      Download {tab === "youtube" ? "YouTube" : tab === "instagram" ? "Instagram" : "LinkedIn"} file
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectVariant(v.variant_id)}
                    className={`mt-3 w-full rounded-lg px-3 py-2 text-sm font-semibold ${
                      selectedVariantId === v.variant_id
                        ? "bg-emerald-600 text-emerald-50"
                        : "bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
                    }`}
                  >
                    {selectedVariantId === v.variant_id ? "Selected" : "Select this variant"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {selectionMessage ? <p className="mt-3 text-sm text-zinc-300">{selectionMessage}</p> : null}
    </section>
  );
}
