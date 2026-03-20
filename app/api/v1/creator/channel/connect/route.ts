import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { signIn } from "@/auth";

/**
 * POST /api/v1/creator/channel/connect
 *
 * Returns an authorization URL (Google OAuth) that includes the YouTube readonly scope.
 * After the user consents, Google redirects back to:
 *   GET /api/v1/creator/channel/connect/callback
 */
export async function POST(req: NextRequest) {
  const sessionOr401 = await requireAuth();
  if (sessionOr401 instanceof Response) return sessionOr401;
  const session = sessionOr401;

  const userId = session.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const callbackPath = "/api/v1/creator/channel/connect/callback";

  const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly";
  const baseGoogleScopes = "openid email profile";

  const authorizationParams: Record<string, string> = {
    // Some auth setups override provider scopes when `scope` is explicitly provided.
    // Request the base identity scopes plus the incremental YouTube scope.
    scope: `${baseGoogleScopes} ${youtubeScope}`,
    prompt: "consent",
    access_type: "offline",
    response_type: "code",
    // Ensures previously granted scopes remain granted while adding new scopes.
    include_granted_scopes: "true",
  };

  // signIn({ redirect: false }) returns a URL instead of redirecting automatically.
  const authorizationUrl = await signIn(
    "google",
    { redirectTo: callbackPath, redirect: false },
    authorizationParams
  );
  if (!authorizationUrl || typeof authorizationUrl !== "string") {
    return NextResponse.json({ error: "Failed to build OAuth authorization URL" }, { status: 500 });
  }

  // Best-effort debug: extract scope param from the generated URL.
  let requestedScopeFromUrl: string | null = null;
  try {
    const u = new URL(authorizationUrl);
    requestedScopeFromUrl = u.searchParams.get("scope");
  } catch {
    // ignore
  }

  console.log("[api/v1/creator/channel/connect] requested youtube scope:", youtubeScope);
  console.log("[api/v1/creator/channel/connect] requested base scopes:", baseGoogleScopes);
  console.log("[api/v1/creator/channel/connect] url scope param:", requestedScopeFromUrl);

  return NextResponse.json(
    { authorizationUrl, youtubeScope, requestedScopeFromUrl },
    { status: 200 }
  );
}

