# Thumbnail generation — system overview

This document is a **high-level** description of how thumbnail generation works in Repurpo: what problems it solves, how a creator moves through the product, and how the major pieces fit together. It is meant for onboarding and planning, not as an implementation blueprint.

For deeper technical mapping, see **`ARCHITECTURE_ALIGNMENT.md`**. For execution checklists and phase plans, see **`build_plan_full.md`** and the phase-specific docs in this folder. For the **end-to-end hybrid pipeline** (segmentation → Flux background → composite → coherence → code text), use **`hybrid_pipeline_implementation_blueprint.md`** as the detailed engineering blueprint.

---

## What we built

Creators get **four distinct thumbnail options** per generation pass for a video, each labeled by **intent** (e.g. safer vs bolder vs more curiosity-driven). The system combines:

- **Your channel’s visual style** (when you connect YouTube and we analyze recent thumbnails),
- **What’s in this video** (transcript, structure, and scored frames),
- **Deterministic rendering** (layout, typography, contrast rules) so outputs are predictable and brand-safe.

Over time, **your choices** among the four options refine a **personal style profile** so future generations feel more like *your* channel—not a generic template.

---

## End-to-end flow (creator’s view)

1. **Style context** — Optionally connect YouTube so we can infer a starting style. If you skip that, you can pick a starting **layout style** or use defaults, and you can always adjust **manual style settings** later.
2. **Generate** — You start thumbnail generation for a project (video). A background job runs: it picks strong frames, builds a **strategy brief** for this video (headline ideas, emotion, layout hints), and renders **four variants** from that brief.
3. **Review** — You see a grid of previews with download options for common platforms. You can tweak on-screen text where supported and **regenerate** within product limits.
4. **Choose** — You select the variant you want. That choice feeds **style learning** (see below). If you leave without choosing, we record a light “no pick” signal—without punishing individual variants unfairly.
5. **Iterate** — You can refresh channel analysis occasionally, reset learning to the channel baseline, or pin specific style controls so they aren’t overwritten by learning.

---

## Architecture at a glance (three layers)

The implementation follows a **three-layer** separation so style, content, and pixels are owned by different stages—roughly:

| Layer | Role | Plain-language summary |
|--------|------|-------------------------|
| **Channel style** | Establish and update *how* thumbnails should feel | Ingest reference thumbnails from your channel, aggregate signals into a **creator style profile**, and merge in **manual preferences** where you pin them. |
| **Per-video strategy** | Decide *what* to say and *which frames* to lean on | Use transcript and video context to produce a **brief**: headline, supporting text, emotion, and frame references. A language model helps draft the structured brief; **text is not rendered as AI pixels** in the final image. |
| **Rendering** | Turn the brief + frame assets into **finished images** | A **deterministic** pipeline: templates, layout, fonts, color grading, and accessibility-style contrast checks. Optional **background-only** enhancement may exist behind flags; if it isn’t used or fails QA, the system falls back safely. |

Nothing in this overview prescribes a single vendor or model name; those choices are implementation details and may evolve.

---

## The four variants

Each generation produces **exactly four** variants with fixed **roles** (safe, bold, curiosity-oriented, minimal). They share a common brief but differ in how strongly each style treatment is applied—so you get real diversity without a random number of outputs.

---

## Learning and preferences

- **Learning** — When you **select** a variant, we update your style profile in a **controlled** way (gradual updates, stability rules, and guards against oscillating behavior).
- **Explicit preferences** — When you set **manual style** in settings, we **pin** the dimensions you changed. Learning can still adjust **unpinned** dimensions unless you’ve locked everything through legacy behavior.
- **Resets and rescrapes** — You can reset learning toward your **last channel scrape** or trigger a **fresh scrape** within product rate limits.

---

## What this overview deliberately omits

To avoid turning this into a public blueprint, we do **not** document here:

- Internal job names, queue topology, or exact API payloads.
- Prompt text, model identifiers, or tuning parameters.
- Database schemas and file-level module maps.

Those belong in **internal** engineering docs and code, not in this overview.

---

## Related documents

| Document | Use |
|----------|-----|
| `build_plan_full.md` | Phased roadmap and release gates |
| `hybrid_pipeline_implementation_blueprint.md` | Full hybrid architecture: modules, DB, APIs, queue, fallbacks, sprints (internal build spec) |
| `ARCHITECTURE_ALIGNMENT.md` | Spec ↔ implementation mapping (for engineers) |
| `phase5_selection_ui_execution_plan.md` | Selection UI and learning UX |
| `implementation_gap_notes.md` | Known deltas vs the original product spec |

---

*This overview is maintained for clarity; it is not a substitute for the product specification or legal agreements.*
