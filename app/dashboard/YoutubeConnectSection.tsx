"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";

/**
 * Dashboard: incremental OAuth for `youtube.readonly` + redirect to connect callback
 * (enqueues channel scrape via shared helper).
 */
export function YoutubeConnectSection() {
  const sp = useSearchParams();
  const queueMissing = sp.get("queueMissing") === "1";
  const tokenStatus = sp.get("youtubeTokenStatus");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConnect() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/creator/channel/connect", { method: "POST" });
      const data = (await res.json()) as { authorizationUrl?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Could not start YouTube connection");
      }
      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
        return;
      }
      throw new Error("No authorization URL returned");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-10 rounded-lg border border-zinc-800 bg-zinc-950/40 px-4 py-4">
      <h2 className="text-sm font-medium text-zinc-100">YouTube channel (thumbnail taste model)</h2>
      <p className="mt-2 text-xs text-zinc-500">
        Connect with the YouTube read-only scope so we can scrape your recent thumbnails and build a
        style profile (Track A). Google sign-in already requests this scope; use this if you need to
        re-consent or connect from a credentials-only account.
      </p>
      {queueMissing && (
        <p className="mt-3 text-xs text-amber-500">
          Background jobs need <code className="rounded bg-zinc-900 px-1">REDIS_URL</code> — channel
          scrape was not queued. Configure Redis and try again.
        </p>
      )}
      {tokenStatus === "needs_reauth" && (
        <p className="mt-3 text-xs text-amber-500">
          YouTube scope may be missing — use the button below to re-authorize with{" "}
          <code className="rounded bg-zinc-900 px-1">youtube.readonly</code>.
        </p>
      )}
      {tokenStatus === "missing_refresh" && (
        <p className="mt-3 text-xs text-amber-500">
          Refresh token missing — try reconnecting so offline access can be stored.
        </p>
      )}
      {error && (
        <p className="mt-3 text-xs text-red-400" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void handleConnect()}
        disabled={busy}
        className="mt-4 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50"
      >
        {busy ? "Opening Google…" : "Connect / refresh YouTube access"}
      </button>
    </div>
  );
}
