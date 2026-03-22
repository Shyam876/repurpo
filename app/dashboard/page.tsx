import { Suspense } from "react";
import { auth, signOut } from "@/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { YoutubeConnectSection } from "./YoutubeConnectSection";
import { TasteColdStartPicker } from "./TasteColdStartPicker";

export default async function DashboardPage() {
  const session = await auth();

  const userId = session?.user?.id;
  if (!userId) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="mt-4 text-zinc-400">
          You need to be signed in to view your projects.
        </p>
      </div>
    );
  }

  const projects = await prisma.project.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  async function createProject(userId: string, formData: FormData) {
    "use server";
    const title = (formData.get("title") as string | null)?.trim() || null;

    const project = await prisma.project.create({
      data: {
        userId,
        title,
        sourceType: "upload",
        status: "draft",
      },
    });

    redirect(`/project/${project.id}`);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <a
            href="/dashboard/settings"
            className="text-sm text-zinc-500 underline hover:text-zinc-300"
          >
            Settings
          </a>
          <form action={createProject.bind(null, userId)} className="flex items-center gap-2">
            <input
              name="title"
              type="text"
              placeholder="New project title (optional)"
              className="w-48 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500"
            />
            <button
              type="submit"
              className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-zinc-200 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              New project
            </button>
          </form>
        </div>
        {session?.user && (
          <div className="flex items-center gap-4">
            <span className="text-sm text-zinc-600 dark:text-zinc-400">
              {session.user.name ?? session.user.email}
              {session.user.name && session.user.email && (
                <span className="ml-1 text-zinc-500">
                  ({session.user.email})
                </span>
              )}
            </span>
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/" });
              }}
            >
              <button
                type="submit"
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Sign out
              </button>
            </form>
          </div>
        )}
      </div>
      <div className="mt-8">
        {projects.length === 0 ? (
          <p className="text-zinc-400">You don&apos;t have any projects yet.</p>
        ) : (
          <div className="space-y-4">
            {projects.map((project) => (
              <a
                key={project.id}
                href={`/project/${project.id}`}
                className="block rounded-lg border border-zinc-800 bg-zinc-950/60 px-4 py-3 hover:border-zinc-600 hover:bg-zinc-900/60"
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-medium text-zinc-100">
                      {project.title || "Untitled project"}
                    </h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Created{" "}
                      {project.createdAt.toLocaleDateString(undefined, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-zinc-700 px-2 py-0.5 text-xs capitalize text-zinc-300">
                    {project.status}
                  </span>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
      <Suspense fallback={null}>
        <YoutubeConnectSection />
      </Suspense>
      <Suspense fallback={null}>
        <TasteColdStartPicker />
      </Suspense>

      {(process.env.INTERNAL_TOOLS_ENABLED === "true" ||
        (process.env.INTERNAL_TOOLS_EMAILS?.trim().length ?? 0) > 0) && (
        <p className="mt-6 text-xs text-zinc-600">
          <a href="/internal/taste-history" className="underline hover:text-zinc-400">
            Internal: taste history (debug)
          </a>
        </p>
      )}

      <p className="mt-4 text-sm text-zinc-500">
        <a href="/" className="underline hover:text-zinc-400">
          Back to home
        </a>
      </p>
    </div>
  );
}
