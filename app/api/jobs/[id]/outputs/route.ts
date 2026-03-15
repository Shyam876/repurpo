import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getDownloadUrl } from "@/lib/storage";
import {
  OUTPUT_TYPE_TRANSCRIPT,
  OUTPUT_TYPE_ANALYSIS_CHAPTERS,
  OUTPUT_TYPE_ANALYSIS_MOMENTS,
  OUTPUT_TYPE_COPY,
  OUTPUT_TYPE_CAPTIONS,
  OUTPUT_TYPE_CLIPS,
  OUTPUT_TYPE_THUMBNAILS,
  OUTPUT_TYPE_POSTERS,
} from "@/lib/job-output-types";
import type {
  TranscriptPayload,
  AnalysisChaptersPayload,
  AnalysisMomentsPayload,
  CopyPayload,
  CaptionsPayload,
  ClipsPayload,
  ClipItem,
  ThumbnailItem,
  ThumbnailsPayload,
  PosterItem,
  PostersPayload,
} from "@/lib/job-output-types";

export type ClipItemWithUrls = ClipItem & { videoUrl?: string; srtUrl?: string };
export type ThumbnailItemWithUrl = ThumbnailItem & { imageUrl?: string };
export type PosterItemWithUrl = PosterItem & { imageUrl?: string };

export type JobOutputsResponse = {
  transcript?: TranscriptPayload;
  analysis_chapters?: AnalysisChaptersPayload;
  analysis_moments?: AnalysisMomentsPayload;
  /** Copy per platform (key = platform id) */
  copy?: Record<string, CopyPayload>;
  /** Captions with optional signed SRT download URL */
  captions?: CaptionsPayload & { srtUrl?: string };
  /** Clips with signed videoUrl and srtUrl per clip */
  clips?: { clips: ClipItemWithUrls[] };
  /** Thumbnails with signed imageUrl per concept */
  thumbnails?: { concepts: ThumbnailItemWithUrl[] };
  /** Posters with signed imageUrl per poster */
  posters?: { posters: PosterItemWithUrl[] };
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
          OUTPUT_TYPE_COPY,
          OUTPUT_TYPE_CAPTIONS,
          OUTPUT_TYPE_CLIPS,
          OUTPUT_TYPE_THUMBNAILS,
          OUTPUT_TYPE_POSTERS,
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
    } else if (row.outputType === OUTPUT_TYPE_COPY) {
      if (!result.copy) result.copy = {};
      result.copy[row.platform] = payload as CopyPayload;
    } else if (row.outputType === OUTPUT_TYPE_CAPTIONS) {
      const captions = payload as CaptionsPayload;
      result.captions = { ...captions };
      if (captions?.srtStorageKey) {
        try {
          result.captions.srtUrl = await getDownloadUrl({
            key: captions.srtStorageKey,
            expiresInSeconds: 60 * 60,
          });
        } catch (_) {
          // omit srtUrl if signing fails (e.g. S3 not configured)
        }
      }
    } else if (row.outputType === OUTPUT_TYPE_CLIPS) {
      const clipsPayload = payload as ClipsPayload;
      if (clipsPayload?.clips?.length) {
        const clipsWithUrls: ClipItemWithUrls[] = await Promise.all(
          clipsPayload.clips.map(async (clip) => {
            const out: ClipItemWithUrls = { ...clip };
            try {
              out.videoUrl = await getDownloadUrl({
                key: clip.videoStorageKey,
                expiresInSeconds: 60 * 60,
              });
            } catch (_) {}
            if (clip.srtStorageKey) {
              try {
                out.srtUrl = await getDownloadUrl({
                  key: clip.srtStorageKey,
                  expiresInSeconds: 60 * 60,
                });
              } catch (_) {}
            }
            return out;
          })
        );
        result.clips = { clips: clipsWithUrls };
      } else {
        result.clips = { clips: [] };
      }
    } else if (row.outputType === OUTPUT_TYPE_THUMBNAILS) {
      const thumbPayload = payload as ThumbnailsPayload;
      if (thumbPayload?.concepts?.length) {
        const conceptsWithUrls: ThumbnailItemWithUrl[] = await Promise.all(
          thumbPayload.concepts.map(async (c) => {
            const out: ThumbnailItemWithUrl = { ...c };
            try {
              out.imageUrl = await getDownloadUrl({
                key: c.imageStorageKey,
                expiresInSeconds: 60 * 60,
              });
            } catch (_) {}
            return out;
          })
        );
        result.thumbnails = { concepts: conceptsWithUrls };
      } else {
        result.thumbnails = { concepts: [] };
      }
    } else if (row.outputType === OUTPUT_TYPE_POSTERS) {
      const posterPayload = payload as PostersPayload;
      if (posterPayload?.posters?.length) {
        const postersWithUrls: PosterItemWithUrl[] = await Promise.all(
          posterPayload.posters.map(async (p) => {
            const out: PosterItemWithUrl = { ...p };
            try {
              out.imageUrl = await getDownloadUrl({
                key: p.imageStorageKey,
                expiresInSeconds: 60 * 60,
              });
            } catch (_) {}
            return out;
          })
        );
        result.posters = { posters: postersWithUrls };
      } else {
        result.posters = { posters: [] };
      }
    }
  }

  return NextResponse.json(result);
}
