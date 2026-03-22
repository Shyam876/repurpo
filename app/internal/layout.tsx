import { auth } from "@/auth";
import { allowInternalTools } from "@/lib/internal-tools";
import { notFound } from "next/navigation";

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    notFound();
  }
  if (!allowInternalTools(session.user.email)) {
    notFound();
  }
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="border-b border-amber-900/40 bg-amber-950/30 px-4 py-2 text-center text-xs text-amber-200/90">
        Internal tools — enable with <code className="rounded bg-zinc-900 px-1">INTERNAL_TOOLS_ENABLED=true</code> or{" "}
        <code className="rounded bg-zinc-900 px-1">INTERNAL_TOOLS_EMAILS</code>
      </div>
      <div className="mx-auto max-w-5xl px-4 py-8">{children}</div>
    </div>
  );
}
