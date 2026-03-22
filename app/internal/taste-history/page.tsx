import Link from "next/link";
import { TasteHistoryClient } from "./TasteHistoryClient";

export default function InternalTasteHistoryPage() {
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Taste model update history</h1>
        <Link href="/dashboard" className="text-sm text-zinc-500 underline hover:text-zinc-300">
          Dashboard
        </Link>
      </div>
      <p className="mb-6 text-sm text-zinc-400">
        Debug log from <code className="text-emerald-400/90">creator_taste_model_update_history</code> (selections,
        oscillation pauses, etc.).
      </p>
      <TasteHistoryClient />
    </div>
  );
}
