import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { notFound } from "next/navigation";
import { ProjectTitleField } from "./ProjectTitleField";
import { UploadSection } from "./UploadSection";
import { JobConfigForm } from "./JobConfigForm";
import { ThumbnailV1Panel } from "./ThumbnailV1Panel";
import { ArtifactPipelineStatus } from "./ArtifactPipelineStatus";

export default async function ProjectPage({
  params,
}: {
  params: { id: string };
}) {
  const session = await auth();

  if (!session?.user?.id) {
    notFound();
  }

  const project = await prisma.project.findFirst({
    where: {
      id: params.id,
      userId: session.user.id,
    },
  });

  if (!project) {
    notFound();
  }

  const latestArtifactRun = await prisma.artifactPipelineRun.findFirst({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  const initialAnalysisComplete = latestArtifactRun?.status === "completed";

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="mb-6 flex items-center justify-between gap-4">
        <p className="text-sm text-zinc-500">
          Created{" "}
          {project.createdAt.toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })}
        </p>
        <span className="inline-flex items-center rounded-full border border-zinc-700 px-2 py-0.5 text-xs capitalize text-zinc-300">
          {project.status}
        </span>
      </div>

      <ProjectTitleField projectId={project.id} initialTitle={project.title} />

      <UploadSection
        projectId={project.id}
        hasSource={Boolean(project.sourceStorageKey)}
        sourceStorageKey={project.sourceStorageKey}
      />

      {project.sourceStorageKey && (
        <>
          <ArtifactPipelineStatus projectId={project.id} />
          <ThumbnailV1Panel projectId={project.id} />
          <JobConfigForm
            projectId={project.id}
            initialAnalysisComplete={initialAnalysisComplete}
          />
        </>
      )}

      <div className="mt-8 text-sm text-zinc-500">
        <a href="/dashboard" className="underline hover:text-zinc-300">
          Back to dashboard
        </a>
      </div>
    </div>
  );
}

