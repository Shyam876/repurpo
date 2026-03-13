import { auth } from "@/auth";
import { NextResponse } from "next/server";
import type { Session } from "next-auth";

/**
 * Use in API routes (Route Handlers) that require an authenticated user.
 * Returns the session if logged in, or a 401 JSON response if not.
 *
 * @example
 * export async function GET() {
 *   const sessionOr401 = await requireAuth();
 *   if (sessionOr401 instanceof Response) return sessionOr401;
 *   const session = sessionOr401;
 *   // ... use session.user.id, etc.
 * }
 */
export async function requireAuth(): Promise<Session | Response> {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return session;
}
