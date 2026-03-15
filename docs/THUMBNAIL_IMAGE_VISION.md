# Thumbnail & poster image vision — implementation priority

This doc captures the target behavior for thumbnail and poster **image** generation (no text overlay in scope initially) and the order in which to build it.

---

## Design principles

1. **Image-only first** — Focus on generating strong images from the video. Text on thumbnails/posters comes later.
2. **User chooses style** — User picks a visual style (e.g. professional, animated, techie); we generate images in that style from extracted frames.
3. **2–3 images per style** — For the chosen style, produce 2–3 thumbnail concepts (variants).
4. **Intelligent composition** — Detect different “screens”/shot types in the video (e.g. person, computer screen, B-roll) and prompt the image generator to compose them (e.g. person with screen in background).
5. **Smarter frame extraction** — Extract many diverse reference frames from the video (not just one at 10%); ensure they are dissimilar so we have a rich pool for style and composition.

---

## Priority order (how to build it)

Implement in this order so each step has the right foundation.

---

### Priority 1: Multi-frame extraction + diversity

**Goal:** Replace “one frame at 10%” with a **set of diverse keyframes** from the video.

**What to build:**

- **Sample many candidate frames**  
  - Time-based: e.g. every N seconds (5–10s), or one–two frames per chapter (using existing chapter timestamps).  
  - Optional: shot-boundary detection (frame-diff or similar) and sample one frame per shot.

- **Diversity filter**  
  - Compare frames so we keep **non-similar** ones.  
  - Options:  
    - Embedding-based: run frames through a vision/embedding API, then cluster (e.g. k-means) or “farthest-point” sampling so selected frames are maximally different.  
    - Simpler: histogram or perceptual hash; drop frames that are too similar to one already kept.  
  - Output: e.g. **5–15 diverse keyframes** (paths or buffers) for the rest of the pipeline.

**Deliverables:**

- New helper/module: e.g. `lib/thumbnails/frames.ts` (or `lib/frames/`) with:
  - `extractCandidateFrames(sourcePath, durationSeconds, options?)` → list of { timeSeconds, path or buffer }.
  - `selectDiverseFrames(candidates, maxCount, options?)` → subset of diverse frames (using embedding API or hash similarity).
- Thumbnails stage (and later posters) use this list instead of a single `extractFrame` at 10%.

**Why first:** Everything else (style generation, composition) needs a good pool of reference images. Without diversity, “multiple screens” and “2–3 variants” are weak.

---

### Priority 2: Style choice in config + prompt

**Goal:** User selects a **thumbnail style** (e.g. professional, animated, techie); we pass that into the image generator so outputs match the style.

**What to build:**

- **Job config**  
  - New field when user selects “thumbnails”: e.g. `thumbnailStyle: "professional" | "animated" | "techie" | "minimal" | "bold"` (or a small fixed set).  
  - Optional: same for posters, e.g. `posterStyle`, or reuse `thumbnailStyle` for both.

- **UI**  
  - In job config form (platforms + output types), when “thumbnails” is checked, show a **style** dropdown or chips (Professional, Animated, Techie, …).  
  - Store selected value in `job.config.thumbnailStyle`.

- **Backend**  
  - Thumbnails stage reads `config.thumbnailStyle`.  
  - When calling the image API (fal or other), build the prompt with the style: e.g. “Professional LinkedIn-style thumbnail”, “Animated, dynamic thumbnail”, “Techie, tech conference style”.  
  - Style-to-prompt mapping can live in a small constant map or config.

**Deliverables:**

- Schema/config: document `thumbnailStyle` (and optional `posterStyle`) in job config type and API validation.  
- `JobConfigForm`: add style selector when thumbnails (and optionally posters) are selected.  
- Thumbnails stage: read style, pass to image-generation helper (e.g. `lib/thumbnails/styled.ts`) so prompt includes style.  
- Style guide in `lib/thumbnails/styles.ts`: Professional, Animated, Techie, Minimal, Bold (see prompt phrases there).  
- Optional: 1–2 sentence “style guide” per option for prompt engineering (in this doc or a separate prompt doc).

**Why second:** Style is the main user-facing lever and doesn’t depend on composition or shot-type detection. It works with a single “best” frame from Priority 1.

---

### Priority 3: 2–3 variants per style

**Goal:** For the chosen style, generate **2–3 thumbnail concepts** (not just one).

**What to build:**

- **Number of concepts**  
  - Fixed (e.g. 3) or configurable (e.g. 2–3 from config). For MVP, fixed 2 or 3 is enough.

- **Generation**  
  - Call the image API 2–3 times per run:  
    - Same style + same (or different) reference frame(s).  
    - Vary by `seed` if the API supports it, or small prompt tweaks (e.g. “close-up”, “wide shot”, “with emphasis on subject”) so outputs differ.

- **Storage and API**  
  - Same as today: each concept is one image; store under e.g. `jobs/{jobId}/outputs/thumbnails/0.png`, `1.png`, `2.png`.  
  - Existing `ThumbnailsPayload` with `concepts[]` already supports N concepts; ensure UI shows all 2–3.

**Deliverables:**

- Thumbnails stage: loop 2–3 times (or use `NUM_CONCEPTS = 3`), each time calling the image generator with style + reference frame; optionally vary seed or prompt.  
- No new API shape; just more items in `concepts`.  
- UI (StatusClient / review): display all concepts.

**Why third:** Builds directly on Priority 2; no new infrastructure, just more calls and maybe seed/prompt variation.

---

### Priority 4: Shot-type labels (person / screen / other)

**Goal:** For each keyframe (from Priority 1), **label** it as e.g. “person”, “screen”, “other” (or similar) so we can later pick “person” + “screen” for composition.

**What to build:**

- **Vision step**  
  - For each diverse keyframe, call a **vision model** (e.g. OpenAI Vision, Claude, or a small local classifier) with the image and ask for a label: e.g. “Is this mostly: (a) person/face, (b) computer/screen, (c) slide/presentation, (d) product, (e) other.”  
  - Or use a dedicated model/API for “scene type” or “thumbnail-relevant label”.

- **Storage**  
  - Attach label to each keyframe in memory for the rest of the pipeline (no need to persist long-term unless you want to reuse later).  
  - Data shape: e.g. `{ timeSeconds, path, label: "person" | "screen" | "other" }`.

- **Fallback**  
  - If vision fails or is skipped (no API key), treat all frames as “other” and skip composition (Priority 5) for that run.

**Deliverables:**

- New helper or step: e.g. `labelKeyframes(frames, options?)` that takes frames, calls vision API, returns frames with `label`.  
- Integrate into thumbnails pipeline after diversity selection: “diverse frames” → “label each” → pass labeled set to generation/composition.

**Why fourth:** Needed for “intelligent composition” (person + screen). Do this before composition so we know which frame is person vs screen.

---

### Priority 5: Multi-image composition (person + screen, etc.)

**Goal:** Use **two (or more) keyframes** together — e.g. one “person” and one “screen” — and ask the image generator to **compose** them (e.g. “person in foreground, computer screen in background”) in the chosen style.

**What to build:**

- **API requirement**  
  - Image model must accept **multiple reference images** + text prompt (e.g. “Use image 1 as the person, image 2 as the screen; generate a professional thumbnail”).  
  - If the current API (e.g. fal) only supports single image, either:  
    - Switch to or add a model that supports multi-image input, or  
    - Do **template-based** composition in our code (e.g. paste screen and person into fixed regions with Sharp), then a single-image “style” pass.

- **Selection**  
  - From labeled keyframes (Priority 4), pick e.g. one “person” and one “screen” (best quality or first available).  
  - Optional: try multiple pairs for the 2–3 variants (e.g. person A + screen A, person A + screen B).

- **Prompt**  
  - Build a composition prompt: e.g. “Generate a [style] thumbnail. First image: person in foreground. Second image: computer screen in background. Combine naturally.”

- **Output**  
  - 1–2 of the 2–3 concepts can be “composed” (if we have person + screen); the rest can stay single-frame + style (Priority 2–3).

**Deliverables:**

- Research: confirm which image API supports multi-image input (fal, Replicate, etc.).  
- New code path in thumbnails (or styled.ts): when labels exist and we have at least one “person” and one “screen”, call composition API with two images + style prompt; otherwise fall back to single-frame + style.  
- Document limitation: “composition only when multi-image API is available and labels succeeded.”

**Why last:** Depends on Priority 1 (diverse frames), Priority 4 (labels), and on having a suitable multi-image API. Fallback is single-frame + style (Priorities 2–3).

---

## Pipeline summary (after all priorities)

1. **Config** — User selects “thumbnails” (and optionally “posters”), picks a **style**, and submits the job.
2. **Frames** — Extract many candidate frames; run diversity filter → **5–15 diverse keyframes**.
3. **Labels** — Run vision on each keyframe → **person / screen / other** (or skip if no API).
4. **Generation**  
   - For **2–3 concepts**:  
     - If composition is enabled and we have person + screen: 1–2 concepts = composed (person + screen + style); remaining = single-frame + style.  
     - Else: all 2–3 = single-frame + style (vary frame or seed).  
   - Each concept uses the chosen **style** in the prompt.
5. **Storage** — Same as today: store image URLs/keys per concept; return in job outputs. No text overlay in this phase.

---

## Implementation notes and limitations

- **Composition (P5):** When `THUMBNAIL_COMPOSE_PROVIDER=gemini` and `GEMINI_API_KEY` are set, composed thumbnails use **Gemini multi-image composition**: foreground image(s) + background image(s) are sent with explicit roles so the model blends them naturally and preserves faces. Otherwise, composition is **template-based**: Sharp composites person (left half) + screen (right half); if `FAL_KEY` is set we optionally run a single style pass on that image. fal’s youtube-thumbnails API accepts only one image, so it cannot do true multi-image composition.
- **When composition runs:** Only when we have at least one frame labeled “person” and one labeled “screen” (from P4 vision). If vision is skipped (no API key) or fails, all frames are labeled “other” and no concepts are composed.
- **How many concepts are composed:** Concept 0 always uses the first person + first screen when available. Concept 1 is also composed when we have a second person or second screen (e.g. person[1]+screen[0] or person[0]+screen[1], or person[1]+screen[1]). Concept 2 is always single-frame + style. So we get 1 or 2 composed concepts and the rest single-frame.
- **Resilience:** If composition (Sharp or fal) throws for a concept, that concept falls back to single-frame + style so the job still completes.

---

## Out of scope for this phase

- **Text on thumbnails/posters** — Headlines, CTAs, and Sharp overlay come later.
- **Poster-specific logic** — Can reuse same frame pool and style; poster layout/size can stay as today unless we add poster-style or composition for posters too.
- **Automatic style suggestion** — For now, user picks style; we don’t infer it from video content.

---

## References

- **Thumbnail flow:** `worker/stages/thumbnails.ts`, `lib/thumbnails/styled.ts`, `lib/thumbnails/gemini-compose.ts` (Gemini multi-image), `lib/thumbnails/ffmpeg.ts`, `lib/thumbnails/render.ts`, `lib/thumbnails/frames.ts` (P1), `lib/thumbnails/styles.ts` (P2), `lib/thumbnails/label-frames.ts` (P4), `lib/thumbnails/compose.ts` (P5).
- **Posters:** `worker/stages/posters.ts` (same frame pool + style; no labeling/composition).
- **Job config:** `app/project/[id]/JobConfigForm.tsx`, `app/api/projects/[id]/job/route.ts` (`thumbnailStyle` in config).
- **Output types:** `lib/job-output-types.ts` (`ThumbnailItem`, `ThumbnailsPayload`).
- **Vision/LLM:** Frame labeling (P4) uses `ANALYSIS_PROVIDER` + OpenAI/Anthropic keys; composition (P5) is template-based (Sharp) then single-image fal pass.

---

*Last updated: from thumbnail vision discussion. Implement in order Priority 1 → 5.*
