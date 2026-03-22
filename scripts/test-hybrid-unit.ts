/**
 * Smoke checks for hybrid helpers (run: npx ts-node --project tsconfig.worker.json -r dotenv/config scripts/test-hybrid-unit.ts)
 */
import assert from "assert";

import { contrastRatioRgb } from "../lib/thumbnail/hybrid/text/select-colours";
import { buildBackgroundPrompt } from "../lib/thumbnail/hybrid/background/build-background-prompt";

assert(contrastRatioRgb("#ffffff", { r: 0, g: 0, b: 0 }) > 10);
assert(contrastRatioRgb("#000000", { r: 255, g: 255, b: 255 }) > 10);

const p = buildBackgroundPrompt({
  template_key: "face_forward_curiosity",
  archetype: "face_forward",
  emotion_target: "curiosity",
  topic_tags: ["typescript", "ai"],
  dominant_palette: ["#112233"],
  placement_hint: "test",
});
assert(p.includes("themes and topics"));
assert(p.includes("typescript"));

console.log("hybrid unit smoke: ok");
