export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-white px-6 text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <div className="max-w-lg border border-neutral-200 p-8 dark:border-neutral-800">
        <p className="text-xs font-medium uppercase tracking-widest text-neutral-500">
          Phase 0 · Foundation
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">BakBak.ai</h1>
        <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
          Modular monolith foundation initialized. Product screens and domain APIs will be added
          in subsequent phases.
        </p>
      </div>
    </main>
  );
}
