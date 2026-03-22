/**
 * Blueprint §21 — run primary, capture fallback code on failure.
 */
export async function withFallback<T>(options: {
  label: string;
  run: () => Promise<T>;
  fallback: () => Promise<T>;
  onFallback: (code: string) => void;
  fallbackCode: string;
}): Promise<T> {
  try {
    return await options.run();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[withFallback:${options.label}]`, err instanceof Error ? err.message : err);
    options.onFallback(options.fallbackCode);
    return options.fallback();
  }
}
