export default function Home() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-16 text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
        Turn one video into a{" "}
        <span className="text-amber-400">ready-to-publish kit</span>
      </h1>
      <p className="mt-6 text-lg text-zinc-400 max-w-2xl mx-auto">
        Upload your long-form video. Get shorts, titles, descriptions, tags,
        thumbnails, posters, and captions — tuned for the platforms you choose.
      </p>
      <div className="mt-10 flex gap-4 justify-center">
        <a
          href="/dashboard"
          className="rounded-lg bg-amber-500 px-6 py-3 font-medium text-zinc-950 hover:bg-amber-400 transition"
        >
          Go to Dashboard
        </a>
        <a
          href="/login"
          className="rounded-lg border border-zinc-600 px-6 py-3 font-medium text-zinc-200 hover:bg-zinc-800 transition"
        >
          Sign in
        </a>
      </div>
      <p className="mt-12 text-sm text-zinc-500">
        <a href="/docs" className="underline hover:text-zinc-400">
          Scope & roadmap
        </a>{" "}
        in the docs
      </p>
    </div>
  );
}
