/** Allowed font families (blueprint §6.4). Bundled paths can be wired via public/fonts when added. */
export const HYBRID_FONT_STACK: Record<string, string> = {
  Inter: "Inter, DejaVu Sans, sans-serif",
  "Bebas Neue": "Bebas Neue, Impact, sans-serif",
  Montserrat: "Montserrat, DejaVu Sans, sans-serif",
  Oswald: "Oswald, Arial Narrow, sans-serif",
};

export function fontWeightToCss(weight: "regular" | "bold" | "black"): number {
  if (weight === "black") return 900;
  if (weight === "bold") return 700;
  return 400;
}
