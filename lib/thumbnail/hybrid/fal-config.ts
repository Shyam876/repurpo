import { fal } from "@fal-ai/client";

export function configureFal(): void {
  const key = process.env.FAL_KEY?.trim();
  if (!key) return;
  fal.config({ credentials: key });
}

export function hasFalKey(): boolean {
  return Boolean(process.env.FAL_KEY?.trim());
}
