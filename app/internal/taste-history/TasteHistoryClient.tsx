"use client";

import { useEffect, useState } from "react";

type HistoryRow = {
  id: string;
  source: string | null;
  reason: string | null;
  beforeParams: unknown;
  afterParams: unknown;
  observed: unknown;
  createdAt: string;
};

export function TasteHistoryClient() {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/v1/creator/taste-model/history?limit=100", { cache: "no-store" });
        const data = (await res.json()) as { history?: HistoryRow[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || "Failed to load history");
        }
        if (!cancelled) setRows(data.history ?? []);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <p className="text-sm text-red-400">{error}</p>;
  }
  if (rows === null) {
    return <p className="text-sm text-zinc-500">Loading…</p>;
  }
  if (rows.length === 0) {
    return <p className="text-sm text-zinc-500">No history rows yet.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-800">
      <table className="w-full min-w-[720px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-zinc-800 bg-zinc-900/80 text-zinc-400">
            <th className="p-2 font-medium">Time</th>
            <th className="p-2 font-medium">Source</th>
            <th className="p-2 font-medium">Reason</th>
            <th className="p-2 font-medium">Before</th>
            <th className="p-2 font-medium">After</th>
            <th className="p-2 font-medium">Observed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-zinc-800/80 align-top hover:bg-zinc-900/40">
              <td className="whitespace-nowrap p-2 text-zinc-300">
                {new Date(r.createdAt).toLocaleString()}
              </td>
              <td className="p-2 text-zinc-400">{r.source ?? "—"}</td>
              <td className="p-2 text-zinc-400">{r.reason ?? "—"}</td>
              <td className="max-w-[180px] p-2 font-mono text-[10px] text-zinc-500">
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.beforeParams, null, 0)}</pre>
              </td>
              <td className="max-w-[180px] p-2 font-mono text-[10px] text-zinc-500">
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.afterParams, null, 0)}</pre>
              </td>
              <td className="max-w-[200px] p-2 font-mono text-[10px] text-zinc-500">
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.observed, null, 0)}</pre>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
