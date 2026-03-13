import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { notFound } from "next/navigation";
import { StatusClient } from "./StatusClient";

export default async function JobStatusPage({
  params,
}: {
  params: { id: string; jobId: string };
}) {
  const session = await auth();

  if (!session?.user?.id) {
    notFound();
  }

  const job = await prisma.job.findFirst({
    where: {
      id: params.jobId,
      project: {
        id: params.id,
        userId: session.user.id,
      },
    },
    include: {
      project: {
        select: {
          id: true,
          title: true,
          createdAt: true,
        },
      },
    },
  });

  if (!job) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="mb-4 text-sm text-zinc-500">
        <a
          href={`/project/${job.project.id}`}
          className="underline hover:text-zinc-300"
        >
          ← Back to project
        </a>
      </div>

      <header className="mb-4">
        <p className="text-xs uppercase tracking-wide text-zinc-500">
          Job for project
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-zinc-100">
          {job.project.title || "Untitled project"}
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          Created{" "}
          {job.project.createdAt.toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })}
        </p>
      </header>

      <StatusClient
        initialJob={{
          id: job.id,
          projectId: job.projectId,
          status: job.status,
          errorMessage: job.errorMessage,
          startedAt: job.startedAt?.toISOString() ?? null,
          completedAt: job.completedAt?.toISOString() ?? null,
        }}
      />
    </div>
  );
}

