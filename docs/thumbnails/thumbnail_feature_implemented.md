# Thumbnail feature — what is implemented today

This document describes the thumbnail system as it exists in the product: behavior, main components, and interfaces. It is self-contained and reflects the current design only.

---

## 1. Purpose

The thumbnail system generates **four** distinct thumbnail **variants** per generation run for a creator’s uploaded video. Each variant has a fixed **role** (safe, bold, curiosity-oriented, minimal). Outputs are stored in object storage and exposed through authenticated HTTP APIs and a project UI.

The system also maintains a **creator style profile** (taste model) used when building a **strategy brief** for each video, and updates that profile from **variant selections** and optional **manual style controls**.

---

## 2. Core concepts

**Thumbnail brief**  
A structured description of what to render for one generation: headline and optional subtext, emotion target, archetype and style parameters, references to primary frame (and optionally secondary frame or uploaded photo), and the four variant roles. Briefs are validated at runtime and persisted.

**Variants**  
Exactly four records per brief, each with a type (`safe`, `bold`, `curiosity_gap`, `minimal`), per-variant rendering overrides (e.g. background treatment, text weight), and links to rendered images in multiple **formats** (YouTube-style, square, LinkedIn-style).

**Thumbnail generation job**  
A tracked background job that moves through **status** stages (queued → extracting frames → scoring → generating brief → composing → complete or failed), with progress and optional time estimates. It is the single path for the current “v1” thumbnail pipeline.

**Creator taste model**  
One row per creator with archetype, confidence, numeric style parameters (face prominence, text size ratio, etc.), categorical fields (colour temperature, contrast, font weight), optional font family, palette, sample metadata, and a **source** (`channel_scrape`, `user_selection`, or `explicit_pref`). Arbitrary JSON **parameters** holds learning weights, oscillation flags, scrape baseline hints, and **explicit_dimensions** (which fields the user pinned via manual edits).

**Channel connection and scrape**  
Optional: linking a YouTube channel, downloading recent thumbnails, running vision-style analysis, and aggregating results into the taste model.

---

## 3. End-to-end pipeline (generation)

1. **Inputs**  
   The worker loads the project video (from cache or storage), reads transcript and analysis artifacts when the main processing job has produced them, and loads the creator’s taste model.

2. **Frame and asset candidates**  
   Candidate moments are derived from scene changes, transcript markers, and optional audio cues. User-uploaded **reference photos** for the project participate in scoring. Frames are extracted, scored along multiple dimensions (sharpness, composition, lighting, etc.), and a small set of **top assets** is chosen for the brief.

3. **Strategy brief**  
   A language-model step produces a validated **ThumbnailBrief** JSON (headline, subtext, emotion, archetype, style fields, frame IDs, variant list). The creator’s taste model is passed in as context; fallbacks exist if the model call fails (when configured).

4. **Variant strategy**  
   Variant rows are created with a **role map** (on-brand, contrast, experimental) driven by archetype confidence, which affects which frame, background treatment, and text styling each variant uses.

5. **Rendering**  
   By default, a **deterministic** composer (Track C) renders each variant from the primary frame image: layout templates, typography, colour grading, contrast checks, and optional background treatment (blur/solid). **Text is drawn in code**, not as model-generated pixels.  
   An environment flag can switch to a **legacy** renderer path for the same pipeline step.  
   **Background extension** via a generative image model is gated behind configuration and a stub implementation: when enabled, it still falls back safely if quality checks fail.

6. **Outputs**  
   Each variant is uploaded in multiple formats (e.g. 1280×720, 1080×1080, 1200×628). Database rows store storage keys and render metadata.

---

## 4. Learning and behavior

**Selection**  
When the user selects a variant, the server records a selection event and runs **learning** on the taste model: exponential moving averages on numeric fields, categorical weight maps, **archetype lock** after three consistent non-explicit selections, and **oscillation detection** (recent selection window with many distinct archetypes) which can pause learning and snap toward a stored scrape baseline.

**Explicit preferences**  
`PATCH` on the taste model accepts partial fields. Each request **merges** which dimensions are **explicitly pinned** in `parameters.explicit_dimensions`. Learning **skips updates** only for pinned dimensions. Rows that were created earlier with `explicit_pref` but **no** `explicit_dimensions` list still behave as **fully** manual (no learning) for backward compatibility.

**Abandonment**  
If the user leaves without selecting, a dedicated endpoint can record a soft abandonment signal.

**Reset**  
Resetting the taste model clears selection history and rebuilds taste from stored channel analyses when available; otherwise the taste row may be removed.

**Rescrape**  
Manual channel rescrape is rate-limited (e.g. weekly) and respects token validity.

---

## 5. HTTP API (authenticated unless noted)

**Thumbnail generation and assets**

- `POST /api/v1/thumbnails/generate` — Start a generation job for a `video_id` (project id). Enforces a **maximum number of completed jobs per video** (initial plus regenerations), a cap on **failed** attempts in a rolling window, and avoids duplicate concurrent jobs for the same video when applicable.  
- `GET /api/v1/thumbnails/job/{job_id}` — Job status, progress, error, and variant payload when complete.  
- `GET /api/v1/thumbnails/video/{video_id}` — Bootstrap: active job, completed variants, brief id, selection, generation counts.  
- `GET /api/v1/thumbnails/{variant_id}/preview` — Signed or proxied preview URL.  
- `GET /api/v1/thumbnails/{variant_id}/download` — Download by format query (e.g. YouTube, Instagram, LinkedIn).  
- `POST /api/v1/thumbnails/{variant_id}/select` — Record selection and trigger learning.  
- `POST /api/v1/thumbnails/{variant_id}/text` — Update headline/subtext and re-render **without** a full new generation.  
- `POST /api/v1/thumbnails/selection/abandon` — Abandonment signal.  
- `POST /api/v1/thumbnails/photos/upload-url` and `.../complete` — Presigned upload flow for optional reference photos.

**Creator taste and channel**

- `GET /api/v1/creator/taste-model` — Read taste model (404 if none).  
- `PATCH /api/v1/creator/taste-model` — Partial explicit preferences; merges `explicit_dimensions` in `parameters`.  
- `POST /api/v1/creator/taste-model/reset` — Reset to channel baseline.  
- `GET /api/v1/creator/taste-model/history` — Append-only taste update history for debugging.  
- `POST /api/v1/creator/channel/connect` — Start OAuth for YouTube read-only access.  
- Callback route for OAuth completion.  
- `GET /api/v1/creator/channel/scrape-status` — Connection and latest scrape job status.  
- `POST /api/v1/creator/channel/rescrape` — Enqueue rescrape with weekly guard.

**Public**  
- `GET /api/v1/public/config` — Safe flags for the client (e.g. whether legacy repurposing-job thumbnails are disabled server-side).

---

## 6. User interface

**Project page**  
A “Thumbnail Flow (v1)” section: generate/regenerate with remaining count, job status labels, optional photo upload, **2×2 grid** of variants with type labels, headline display, **Edit text**, **Select variant**, **Download** tabs per format, and short copy for taste state (loading, locked, learning paused, manual pins). Links to dashboard settings where relevant.

**Dashboard**  
YouTube connect block. **Cold start** picker when no taste row exists: visual archetype tiles, **skip** to default archetype, optional scrape progress banner, link to full settings.

**Settings**  
Dedicated page for **manual style**: archetype, sliders, colour temperature, contrast, font weight; **save** (PATCH), **reset to channel baseline**, **refresh channel** (rescrape) with error handling for rate limits.

**Internal tools** (gated by environment)  
- Taste history table for the signed-in user.

---

## 7. Worker and queues

Thumbnail generation runs in a **worker** process using a job queue (Redis-backed). The main **repurposing** job pipeline can optionally disable its **legacy** thumbnail stage when a server flag is set so that thumbnails are only produced through the **ThumbnailGenerationJob** path described above.

---

## 8. Legacy and coexistence

- **Legacy** thumbnail generation inside the generic **process job** (styled image pipeline) can be **disabled** via environment so that the app and API steer users to the v1 flow only.  
- The client reads this from the public config endpoint and hides legacy thumbnail options in the repurposing job form when disabled.

---

## 9. Design constraints (current behavior)

- **Four** variants per brief; types are fixed.  
- **Runtime validation** of briefs at generation boundaries.  
- **Contrast** handling in the deterministic renderer with fallbacks.  
- **Optional** generative background extension is **not** production-complete; safe fallbacks apply.  
- **Frame scoring** uses heuristic image analysis in-process rather than a separate face-detection service.

---

## 10. Observability

Structured logging hooks exist for thumbnail job lifecycle events (e.g. enqueue, complete, failure) to support operations and debugging.

---

*This document describes the thumbnail system as implemented in the codebase at the time of writing. When behavior changes, update this file to match.*
