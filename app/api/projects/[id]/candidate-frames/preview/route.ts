import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, rm, readFile } from "fs/promises";
import path from "path";
import os from "os";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getProjectVideoPath } from "@/lib/video-cache";
import { extractFrame } from "@/lib/thumbnails/ffmpeg";

/** Preview image cache: key = projectId:timeSeconds, value = { buffer, expires }. TTL 5 min. */
const previewCache = new Map<string, { buffer: Buffer; expires: number }>();
const PREVIEW_CACHE_TTL_MS = 5 * 60 * 1000;
const PREVIEW_MAX_WIDTH = 640;

// GET /api/projects/[id]/candidate-frames/preview?timeSeconds=12.5
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const projectId = params.id;
  const timeSeconds = req.nextUrl.searchParams.get("timeSeconds");
  const t = timeSeconds != null ? parseFloat(timeSeconds) : NaN;
  if (!Number.isFinite(t) || t < 0) {
    return NextResponse.json(
      { error: "timeSeconds query parameter required and must be a non-negative number" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const storageKey = project.sourceStorageKey;
  if (!storageKey) {
    return NextResponse.json(
      { error: "Project has no video" },
      { status: 400 }
    );
  }

  const cacheKey = `${projectId}:${t}`;
  const cached = previewCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return new NextResponse(new Uint8Array(cached.buffer), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  let tempDir: string | null = null;
  try {
    const videoPath = await getProjectVideoPath(projectId, storageKey);
    tempDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-preview-frame-"));
    const outPath = path.join(tempDir, `frame_${String(t).replace(".", "_")}.png`);
    await extractFrame({
      sourcePath: videoPath,
      timeSeconds: t,
      outputPath: outPath,
      maxWidth: PREVIEW_MAX_WIDTH,
    });
    const buffer = await readFile(outPath);
    previewCache.set(cacheKey, {
      buffer,
      expires: Date.now() + PREVIEW_CACHE_TTL_MS,
    });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    console.error("Preview extract error", err);
    return NextResponse.json(
      { error: "Failed to generate preview" },
      { status: 500 }
    );
  } finally {
    if (tempDir) {
      rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
