import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
} from "@/lib/job-output-types";
import type {
  TranscriptPayload,
  AnalysisChaptersPayload,
  AnalysisMomentsPayload,
} from "@/lib/job-output-types";

export type JobOutputsResponse = {
  transcript?: TranscriptPayload;
  analysis_chapters?: AnalysisChaptersPayload;
  analysis_moments?: AnalysisMomentsPayload;
};

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const job = await prisma.job.findFirst({
    where: {
      id: params.id,
      project: { userId },
    },
    select: { id: true },
  });

  if (!job) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const outputs = await prisma.jobOutput.findMany({
    where: {
      jobId: params.id,
      outputType: {
        in: [
          OUTPUT_TYPE_TRANSCRIPT,
          OUTPUT_TYPE_ANALYSIS_CHAPTERS,
          OUTPUT_TYPE_ANALYSIS_MOMENTS,
        ],
      },
    },
  });

  const result: JobOutputsResponse = {};
  for (const row of outputs) {
    const payload = (row.userEditedPayload ?? row.payload) as unknown;
    if (row.outputType === OUTPUT_TYPE_TRANSCRIPT) {
      result.transcript = payload as TranscriptPayload;
    } else if (row.outputType === OUTPUT_TYPE_ANALYSIS_CHAPTERS) {
      result.analysis_chapters = payload as AnalysisChaptersPayload;
    } else if (row.outputType === OUTPUT_TYPE_ANALYSIS_MOMENTS) {
      result.analysis_moments = payload as AnalysisMomentsPayload;
    }
  }

  return NextResponse.json(result);
}
