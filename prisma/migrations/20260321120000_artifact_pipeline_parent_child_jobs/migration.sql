-- Artifact pipeline: parent/child jobs + pipeline run table
CREATE TABLE "ArtifactPipelineRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "rootJobId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "currentStep" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArtifactPipelineRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ArtifactPipelineRun_rootJobId_key" ON "ArtifactPipelineRun"("rootJobId");
CREATE INDEX "ArtifactPipelineRun_projectId_idx" ON "ArtifactPipelineRun"("projectId");

ALTER TABLE "ArtifactPipelineRun" ADD CONSTRAINT "ArtifactPipelineRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ArtifactPipelineRun" ADD CONSTRAINT "ArtifactPipelineRun_rootJobId_fkey" FOREIGN KEY ("rootJobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Job" ADD COLUMN "parentJobId" TEXT;
ALTER TABLE "Job" ADD COLUMN "artifactPipelineRunId" TEXT;
ALTER TABLE "Job" ADD COLUMN "pipelineStep" TEXT;
ALTER TABLE "Job" ADD COLUMN "stepIndex" INTEGER;
ALTER TABLE "Job" ADD COLUMN "artifactRootJobId" TEXT;

CREATE INDEX "Job_parentJobId_idx" ON "Job"("parentJobId");
CREATE INDEX "Job_artifactPipelineRunId_idx" ON "Job"("artifactPipelineRunId");
CREATE INDEX "Job_artifactRootJobId_idx" ON "Job"("artifactRootJobId");

ALTER TABLE "Job" ADD CONSTRAINT "Job_parentJobId_fkey" FOREIGN KEY ("parentJobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Job" ADD CONSTRAINT "Job_artifactPipelineRunId_fkey" FOREIGN KEY ("artifactPipelineRunId") REFERENCES "ArtifactPipelineRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Job" ADD CONSTRAINT "Job_artifactRootJobId_fkey" FOREIGN KEY ("artifactRootJobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
