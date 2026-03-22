/**
 * Gate for /internal debug tools (taste history, etc.).
 * Set INTERNAL_TOOLS_ENABLED=true for any authenticated user, or list emails in INTERNAL_TOOLS_EMAILS.
 */
export function allowInternalTools(userEmail: string | null | undefined): boolean {
  const flag = process.env.INTERNAL_TOOLS_ENABLED?.trim().toLowerCase();
  if (flag === "true" || flag === "1" || flag === "yes" || flag === "on") {
    return true;
  }
  const raw = process.env.INTERNAL_TOOLS_EMAILS?.trim();
  if (!raw || !userEmail) return false;
  const allow = new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  return allow.has(userEmail.trim().toLowerCase());
}
