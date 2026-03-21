"use client";

import { useState, FormEvent } from "react";
import { useRouter } from "next/navigation";

function uploadFileWithProgress(options: {
  url: string;
  file: File;
  contentType: string;
  onProgress: (percent: number) => void;
}): Promise<void> {
  const { url, file, contentType, onProgress } = options;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        onProgress(Math.round((100 * e.loaded) / e.total));
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status})`));
    });
    xhr.addEventListener("error", () => reject(new Error("Network error during upload")));
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.send(file);
  });
}

type Props = {
  projectId: string;
  hasSource: boolean;
  sourceStorageKey?: string | null;
};

export function UploadSection({ projectId, hasSource, sourceStorageKey }: Props) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [isRequestingUrl, setIsRequestingUrl] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (!file) {
      setError("Please select a video file to upload.");
      return;
    }

    if (file.size === 0) {
      setError("The selected file is empty. Please choose another video.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      const mb = Math.round((MAX_FILE_SIZE_BYTES / (1024 * 1024)) * 10) / 10;
      setError(`File is too large. Maximum supported size is ${mb} MB.`);
      return;
    }

    try {
      setIsRequestingUrl(true);

      const res = await fetch(`/api/projects/${projectId}/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          contentType: file.type || "video/mp4",
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data.error as string) || "Failed to get upload URL");
      }

      const { uploadUrl, storageKey } = (await res.json()) as {
        uploadUrl: string;
        storageKey: string;
      };

      setIsRequestingUrl(false);
      setIsUploading(true);
      setUploadPercent(0);

      await uploadFileWithProgress({
        url: uploadUrl,
        file,
        contentType: file.type || "video/mp4",
        onProgress: setUploadPercent,
      });
      setUploadPercent(100);

      // Only after the PUT succeeds, tell the server to mark the project as having a source.
      // This ensures the worker never tries to download before the file is in S3.
      const completeRes = await fetch(`/api/projects/${projectId}/upload-complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storageKey }),
      });

      if (!completeRes.ok) {
        const data = await completeRes.json().catch(() => ({}));
        throw new Error((data.error as string) || "Failed to confirm upload");
      }

      const completeJson = (await completeRes.json().catch(() => ({}))) as {
        warnings?: string[];
        artifactPipeline?: { warnings?: string[] };
      };
      const uploadWarnings = [
        ...(completeJson.warnings ?? []),
        ...(completeJson.artifactPipeline?.warnings ?? []),
      ].filter(Boolean);

      setIsUploading(false);
      setUploadPercent(null);
      setSuccessMessage(
        uploadWarnings.length
          ? `Upload complete. Note: ${uploadWarnings.join(" ")}`
          : "Upload complete. Refreshing project…"
      );
      setFile(null);

      router.refresh();
    } catch (err) {
      console.error(err);
      setIsRequestingUrl(false);
      setIsUploading(false);
      setUploadPercent(null);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while uploading. Please try again."
      );
    }
  }

  const disabled = isRequestingUrl || isUploading;

  return (
    <section className="mt-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <h2 className="text-lg font-semibold text-zinc-100">Source video</h2>
      {hasSource ? (
        <p className="mt-2 text-sm text-zinc-400">
          A video has already been uploaded for this project. One video per
          project; to use a different video, create a new project.
          {sourceStorageKey && (
            <span className="block text-xs text-zinc-600">
              Storage key: {sourceStorageKey}
            </span>
          )}
        </p>
      ) : (
        <p className="mt-2 text-sm text-zinc-400">
          Upload the main video file for this project. Large files may take a
          while to upload depending on your connection.
        </p>
      )}

      {!hasSource && (
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="file"
              className="mb-1 block text-sm font-medium text-zinc-200"
            >
              Video file
            </label>
            <input
              id="file"
              type="file"
              accept="video/*"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
                setSuccessMessage(null);
              }}
              className="block w-full text-sm text-zinc-200 file:mr-4 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
            />
          </div>
          {error && (
            <p className="text-sm text-red-500 dark:text-red-400">{error}</p>
          )}
          {successMessage && (
            <p className="text-sm text-emerald-500 dark:text-emerald-400">
              {successMessage}
            </p>
          )}
          {isUploading && uploadPercent !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-zinc-500">
                <span>Uploading to storage</span>
                <span>{uploadPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-[width] duration-150 ease-out"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
            </div>
          )}
          <button
            type="submit"
            disabled={disabled || !file}
            className="inline-flex items-center rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {isRequestingUrl
              ? "Requesting upload URL..."
              : isUploading
              ? "Uploading..."
              : "Upload video"}
          </button>
        </form>
      )}
    </section>
  );
}

