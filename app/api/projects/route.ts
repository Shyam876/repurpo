import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth-server";

// GET /api/projects - list projects for current user
export async function GET() {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const projects = await prisma.project.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(projects);
}

// POST /api/projects - create a new project for current user
export async function POST(req: NextRequest) {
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

  const { title, sourceType, sourceUrl } = body as {
    title?: string;
    sourceType?: string;
    sourceUrl?: string | null;
  };

  if (sourceType !== "upload" && sourceType !== "url") {
    return NextResponse.json(
      { error: 'sourceType must be "upload" or "url"' },
      { status: 400 }
    );
  }

  if (sourceType === "url") {
    if (!sourceUrl || typeof sourceUrl !== "string") {
      return NextResponse.json(
        { error: "sourceUrl is required when sourceType is 'url'" },
        { status: 400 }
      );
    }
    try {
      // Basic URL validation
      new URL(sourceUrl);
    } catch {
      return NextResponse.json(
        { error: "sourceUrl must be a valid URL" },
        { status: 400 }
      );
    }
  }

  const project = await prisma.project.create({
    data: {
      userId,
      title: title?.trim() || null,
      sourceType,
      sourceUrl: sourceType === "url" ? sourceUrl! : null,
      status: "draft",
    },
  });

  return NextResponse.json(project, { status: 201 });
}

