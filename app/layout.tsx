import type { Metadata } from "next";
import Link from "next/link";
import { auth, signOut } from "@/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "Repurpo.AI — Ready-to-publish kit from your video",
  description:
    "Upload a video, get titles, shorts, thumbnails, captions, and more in minutes.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();

  return (
    <html lang="en">
      <body className="antialiased min-h-screen bg-zinc-950 text-zinc-100">
        <header className="border-b border-zinc-800">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
            <Link href="/" className="text-xl font-semibold tracking-tight">
              Repurpo.AI
            </Link>
            <nav className="flex items-center gap-6">
              <Link
                href="/docs"
                className="text-sm text-zinc-400 hover:text-zinc-200"
              >
                Docs
              </Link>
              {session?.user ? (
                <>
                  <Link
                    href="/dashboard"
                    className="text-sm text-zinc-400 hover:text-zinc-200"
                  >
                    Dashboard
                  </Link>
                  <span className="text-sm text-zinc-500">
                    {session.user.name ?? session.user.email}
                  </span>
                  <form
                    action={async () => {
                      "use server";
                      await signOut({ redirectTo: "/" });
                    }}
                  >
                    <button
                      type="submit"
                      className="text-sm text-zinc-400 hover:text-zinc-200"
                    >
                      Sign out
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="text-sm text-zinc-400 hover:text-zinc-200"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/signup"
                    className="text-sm text-zinc-400 hover:text-zinc-200"
                  >
                    Sign up
                  </Link>
                </>
              )}
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
