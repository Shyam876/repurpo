export default function DocsPage() {
  const docs = [
    { name: "MVP 1.0 Scope", path: "MVP_1.0_SCOPE_REFERENCE.md", desc: "What we're building and for whom." },
    { name: "Architecture", path: "ARCHITECTURE.md", desc: "Layers, components, data flow, domains." },
    { name: "Build spec", path: "BUILD_SPEC.md", desc: "Tech stack, APIs, workers, credits." },
    { name: "14-day roadmap", path: "ROADMAP_14_DAYS.md", desc: "Day-by-day delivery plan." },
  ];
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-2xl font-semibold mb-2">Docs</h1>
      <p className="text-zinc-400 text-sm mb-8">
        Reference docs live in <code className="rounded bg-zinc-800 px-1.5">/docs</code> in the repo. Open them in your editor.
      </p>
      <ul className="space-y-4">
        {docs.map((d) => (
          <li key={d.path} className="border border-zinc-800 rounded-lg p-4">
            <span className="font-medium">{d.name}</span>
            <p className="text-sm text-zinc-400 mt-1">{d.desc}</p>
            <code className="text-xs text-zinc-500 mt-2 block">docs/{d.path}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}
