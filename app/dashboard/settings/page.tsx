import Link from "next/link";
import { ThumbnailStyleSettings } from "./ThumbnailStyleSettings";

export default function DashboardSettingsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-zinc-100">Settings</h1>
        <Link href="/dashboard" className="text-sm text-zinc-500 underline hover:text-zinc-300">
          Back to dashboard
        </Link>
      </div>

      <section className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-6">
        <h2 className="text-lg font-semibold text-zinc-100">Thumbnail style</h2>
        <p className="mt-2 text-sm text-zinc-400">
          Explicit preferences are saved as manual style (<code className="text-xs text-emerald-400/90">explicit_pref</code>
          ). They override inferred channel style and disable automatic learning from variant selections until you reset
          taste or change source via rescrape.
        </p>
        <div className="mt-6">
          <ThumbnailStyleSettings />
        </div>
      </section>
    </div>
  );
}
