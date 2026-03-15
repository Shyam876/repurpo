import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";
import { getUploadUrl } from "@/lib/storage";

// POST /api/projects/[id]/upload-url
// Body: { fileName: string; contentType: string }
export async function POST(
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { fileName, contentType } = body as {
    fileName?: string;
    contentType?: string;
  };

  if (!fileName || typeof fileName !== "string") {
    return NextResponse.json(
      { error: "fileName is required" },
      { status: 400 }
    );
  }

  if (!contentType || typeof contentType !== "string") {
    return NextResponse.json(
      { error: "contentType is required" },
      { status: 400 }
    );
  }

  // Basic safeguard: only allow video-like content types for now.
  if (!contentType.startsWith("video/")) {
    return NextResponse.json(
      { error: "Only video uploads are supported" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findFirst({
    where: { id: params.id, userId },
  });

  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (project.sourceStorageKey) {
    return NextResponse.json(
      { error: "This project already has a video. One video per project." },
      { status: 409 }
    );
  }

  const safeFileName = fileName.replace(/[^a-zA-Z0-9_.-]/g, "_");
  const key = `${project.id}/upload/${safeFileName}`;

  let uploadUrl: string;
  try {
    uploadUrl = await getUploadUrl({
      key,
      contentType,
    });
  } catch (error) {
    console.error("Error generating upload URL", error);
    return NextResponse.json(
      { error: "Failed to generate upload URL" },
      { status: 500 }
    );
  }

  // Do NOT set sourceStorageKey here. It is set only after the client confirms
  // upload completed via POST /api/projects/[id]/upload-complete, so the worker
  // never tries to download before the file is in S3.

  return NextResponse.json(
    {
      uploadUrl,
      storageKey: key,
    },
    { status: 200 }
  );
}

