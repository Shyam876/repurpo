import { auth, signIn } from "@/auth";
import { getAuthErrorMessage } from "@/lib/auth-error-messages";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

function getBaseUrl() {
  const headersList = headers();
  const host = headersList.get("host") ?? "localhost:3000";
  const proto = headersList.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

export default async function SignupPage({
  searchParams,
}: {
  searchParams: { callbackUrl?: string; error?: string };
}) {
  const session = await auth();
  if (session) redirect("/dashboard");

  const callbackUrl = searchParams.callbackUrl ?? "/dashboard";
  const error = searchParams.error;

  return (
    <div className="mx-auto max-w-sm px-4 py-12">
      <h1 className="text-2xl font-semibold">Create an account</h1>

      {error && (
        <p className="mt-2 rounded bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">
          {getAuthErrorMessage(error)}
        </p>
      )}

      <div className="mt-6 space-y-6">
        <form
          action={async (formData: FormData) => {
            "use server";
            const callbackPath = "/api/v1/creator/channel/connect/callback";

            // Let NextAuth handle the redirect after Google auth.
            // This should call our connect callback so we can upsert `CreatorYoutubeConnection`.
            await signIn("google", { redirectTo: callbackPath });
          }}
        >
          <input type="hidden" name="callbackUrl" value={callbackUrl} />
          <button
            type="submit"
            className="w-full rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 shadow-sm hover:bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Sign up with Google
          </button>
        </form>

        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <span className="w-full border-t border-zinc-300 dark:border-zinc-600" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-white px-2 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              Or sign up with email
            </span>
          </div>
        </div>

        <form
          action={async (formData: FormData) => {
            "use server";
            const email = (formData.get("email") as string) ?? "";
            const password = (formData.get("password") as string) ?? "";
            const name = (formData.get("name") as string)?.trim() || undefined;
            const redirectTo = (formData.get("callbackUrl") as string) || "/dashboard";

            const base = getBaseUrl();
            const res = await fetch(`${base}/api/auth/signup`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email, password, name }),
            });

            const data = await res.json().catch(() => ({}));

            if (!res.ok) {
              redirect(
                `/signup?error=${encodeURIComponent((data.error as string) ?? "Sign up failed")}&callbackUrl=${encodeURIComponent(redirectTo)}`
              );
            }

            await signIn("credentials", {
              email,
              password,
              redirectTo,
            });
          }}
          className="space-y-4"
        >
          <input type="hidden" name="callbackUrl" value={callbackUrl} />
          <div>
            <label
              htmlFor="email"
              className="mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300"
            >
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder-zinc-400"
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label
              htmlFor="name"
              className="mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300"
            >
              Name <span className="text-zinc-500">(optional)</span>
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder-zinc-400"
              placeholder="Your name"
            />
          </div>
          <div>
            <label
              htmlFor="password"
              className="mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300"
            >
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder-zinc-400"
              placeholder="At least 8 characters"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-500 focus:ring-offset-2 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            Sign up
          </button>
        </form>
      </div>

      <p className="mt-8 text-center text-sm text-zinc-600 dark:text-zinc-400">
        Already have an account?{" "}
        <a
          href={`/login${callbackUrl !== "/dashboard" ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ""}`}
          className="font-medium text-zinc-900 underline hover:text-zinc-700 dark:text-zinc-200 dark:hover:text-zinc-300"
        >
          Sign in
        </a>
      </p>
      <p className="mt-4 text-center text-sm">
        <a
          href="/"
          className="text-zinc-500 underline hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          Back to home
        </a>
      </p>
    </div>
  );
}
