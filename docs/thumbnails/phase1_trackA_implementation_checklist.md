# Phase 1 (Track A) — Channel Ingestion & Taste Model (Implementation Checklist)

This document is a reference checklist for implementing `Phase 1 — Track A: Channel Ingestion & Taste Model` from `docs/thumbnails/build_plan_full.md`.

## Confirmed product decisions (from conversation)

1. Recency weighting: Option A
  - Sort analyzed reference thumbnails newest → oldest.
  - Let `n = number analyzed (<= 20)`.
  - `recentCount = ceil(n/2)`.
  - First `recentCount` items are “recent” and get weight `1.5`.
  - Remaining items are “older” and get weight `1.0`.
2. Dominant palette `top 5`:
  - Use thumbnail `dominant_colors[]` hex values produced by the vision analyzer.
  - Canonicalize hex, then quantize colors into deterministic RGB buckets.
  - Aggregate recency-weighted bucket frequencies to select top 5 buckets.
  - Output a representative hex per bucket deterministically.
3. Learning-loop mapping:
  - “Variant → observed taste dimension mapping” must follow the doc semantics.
  - Learning loop should use persisted “observed” mappings logged at generation time (not guessed inference).
4. Down-weight multiplier for “no custom thumbnails”:
  - You said “anything is fine”.
  - Recommended default for MVP: `0.6` (tune later).

## Glossary

1. “Reference thumbnail”: the downloaded YouTube thumbnail used for style analysis.
2. “Vision analyzer output”: JSON validated fields from Claude vision for a reference thumbnail.
3. “Taste model”: persisted creator preferences (`creator_taste_models`) aggregated from many analyzer outputs.
4. “Learning loop”: backend updates to taste model driven by user selection events (EMA + archetype lock rules).

## Phase 1 end-to-end data flow

1. User action: connect YouTube (OAuth incremental scope).
2. Backend: store channel connection metadata tied to your authenticated `userId`.
3. Worker: run async “channel scrape job” that downloads last 20 thumbnails, runs vision analysis (max 20), and aggregates into `CreatorTasteModel`.
4. User action: user selects one of the 4 variants for a generated brief.
5. Backend: call learning-loop service `applySelectionToTasteModel(...)` to update taste model deterministically.

## Implementation scope by subtask

### Operational wiring (implemented)

- **Google sign-in** (`auth.ts`): upserts `CreatorYoutubeConnection`, then **`enqueueChannelScrapeAfterGoogleSignIn`** — creates a `ChannelScrapeJob` and **enqueues BullMQ** `channelScrape` when tokens are `valid`, there is **no active** queued/scraping job, and **`lastScrapedAt` is older than 7 days** (same window as the worker skip).
- **Explicit connect** (`POST /api/v1/creator/channel/connect` → Google → `GET .../connect/callback`): uses **`enqueueChannelScrapeAfterExplicitConnect`** — creates jobs with **`forceRefresh: true`** so the worker **bypasses the weekly quota** (user-initiated reconnect). Still dedupes an active queued/scraping job for the same user.
- **Dashboard**: `YoutubeConnectSection` calls `POST /api/v1/creator/channel/connect` for re-consent / incremental scope.

### 1.1 OAuth scope extension + connect endpoint (`POST /api/v1/creator/channel/connect`)

Goal: enable Track A scraping by granting YouTube scope and storing connection metadata.

#### Tasks

1. Incremental OAuth scope: request `https://www.googleapis.com/auth/youtube.readonly` during “connect”.
2. Ensure refresh token is obtained for offline scraping.
3. Persist connection metadata per creator:
  - stable mapping `app userId -> youtube connection record`
  - store channel id after validating access
  - store token status and refresh token securely (never return refresh token to the client)
4. Trigger a background scrape job on connect.
5. Make connect endpoint return quickly:
  - it either returns an authorization URL (if using redirect flow) or accepts an OAuth code (if you already handle callbacks)
  - scrape should start asynchronously after the connection is finalized.

#### DB models you will need

1. `creator_youtube_connections`
  - `userId (unique)`
  - `youtubeChannelId`
  - token metadata/status (valid/expired/needs_reauth)
  - timestamps: `connectedAt`, `updatedAt`
2. `channel_scrape_jobs` (or `channel_scrape_runs`)
  - `userId`
  - `youtubeChannelId`
  - `status/progress/error`
  - timestamps: `startedAt`, `completedAt`
  - `lastScrapedAt` bookkeeping (can live in the connection record too)

#### Acceptance criteria

1. Connect endpoint returns quickly.
2. Scrape is asynchronous and retryable.
3. DB has a stable “connection record” tied to `userId`.

#### Failure handling

1. If tokens are missing/invalid, scrape job fails deterministically with a clear `error`.
2. If OAuth consent did not include YouTube scope, mark connection as `needs_reauth`.
3. Rate limit errors are handled with retries/backoff.

---

### 1.2 Channel scraper + thumbnail download

Goal: fetch up to 20 public thumbnails and store them in S3 immediately.

#### Tasks

1. Fetch last 20 videos’ thumbnails (YouTube Data API v3).
  - Use `maxResults=20`
  - order by date
  - filter type=video
2. Extract thumbnail URL for each video:
  - prefer `maxres.url`
  - fallback to `high.url`
3. Download and store in CDN/S3 under:
  - `/creator/{creator_id}/reference_thumbs/{video_id}.jpg`
4. Persist reference thumbnail metadata:
  - `videoId` (unique per creator)
  - `storageKey`
  - `thumbnailSource` (maxres/high/missing)
  - `downloadedAt`
  - `hasCustomThumbnail` boolean (proxy for quality)
5. Quota and resilience:
  - one scrape per creator per week max
  - aggressive caching:
    - do not redownload if the reference thumbnail already exists and is valid
    - do not reanalyze if analyzer schema version matches and analysis is cached
  - exponential backoff on quota errors
6. Graceful “no custom thumbnails” behavior:
  - ingest videos anyway
  - store a “missing/low custom thumbnail” signal

#### DB models you will need

1. `creator_reference_thumbnails`
  - `userId`
  - `videoId`
  - `storageKey`
  - `thumbnailSource`
  - `downloadedAt`
  - `hasCustomThumbnail`
  - optional `analysisStatus`, `analysisSchemaVersion`, `analyzedAt`

#### Acceptance criteria

1. Taste inference does not depend on YouTube URLs remaining valid.
2. Scrape handles missing thumbnail URLs without failing the entire job.
3. Quota safety: no more than one scrape per creator per week max.

---

### 1.3 Vision style analyser → JSON-only extraction (max 20 per creator)

Goal: analyze each reference thumbnail using Claude vision and extract strict JSON fields.

#### Tasks

1. Analyze up to `max 20` thumbnails per creator per scrape.
2. For each un-analyzed reference thumbnail:
  - call Claude vision with JSON-only output prompt
3. Required analyzer output fields
  - `archetype`
  - `face_prominence`
  - `text_size_ratio`
  - `colour_temperature`
  - `contrast_level`
  - `font_weight`
  - `emotion`
  - `dominant_colors[]` (hex)
4. Runtime validation:
  - use Zod (or equivalent) to enforce schema correctness
  - sanitize hex formats to `#RRGGBB`
  - clamp numeric fields to safe ranges
5. Cache results permanently:
  - never reanalyze the same reference thumbnail for the same analyzer schema version
6. Batching where possible:
  - if the vision provider supports multi-image requests, group requests (2–5 per call depending on provider limits)
  - otherwise parallelize with concurrency cap

#### DB models you will need (recommended)

1. `creator_thumbnail_style_analyses` (or merge with reference thumbnail metadata)
  - `userId`
  - `videoId`
  - `analysisSchemaVersion`
  - validated analyzer output JSON (normalized fields)
  - optional raw provider response for debugging
  - unique constraint: `(userId, videoId, analysisSchemaVersion)`

#### Acceptance criteria

1. Analyzer output never passes without runtime schema validation.
2. Permanent caching prevents duplicate vision calls.

#### Failure handling

1. If an individual thumbnail analysis fails validation:
  - record analysis error
  - continue with remaining thumbnails
2. If most thumbnails fail:
  - job should still complete with low-confidence taste model (per doc).

---

### 1.4 Aggregate into `CreatorTasteModel` with recency bias

Goal: aggregate analyzer outputs into one persisted taste model with deterministic rules.

#### Tasks

1. Weighted vote aggregation:
  - Apply Option A recency weighting
2. Persist into `creator_taste_models`:
  - `archetype`
  - `archetype_confidence`
  - numeric parameters as weighted means (weighted by recency)
  - `dominant_palette` (top 5 buckets via hybrid quantization)
  - `sample_count`, `last_updated`
  - `source` tagged as `channel_scrape`
3. Down-weight for channels with no custom thumbnails:
  - multiply overall contribution weight by recommended multiplier (`0.6` default)
  - persist the resulting taste parameters deterministically

#### Palette algorithm (hybrid quantization)

1. For each thumbnail analysis:
  - take `dominant_colors[]` hex values
2. Canonicalize hex strings to `#RRGGBB`
3. Quantize RGB:
  - recommended MVP: quantize each channel to 16 levels (bucket size `16`)
  - example: bucket value = `round(channel / 16) * 16`, clamped 0–255
4. Compute recency-weighted bucket totals across thumbnails
5. Pick top 5 buckets by total weight
6. Choose representative hex deterministically:
  - centroid rounded back to hex, or most frequent original hex within bucket with deterministic tie-break

#### Dominant palette acceptance criteria

1. Deterministic: same inputs produce same bucket selection.
2. Robust: avoids unstable palettes due to minor hex variations.

---

### 1.5 Learning-loop backend logic (`applySelectionToTasteModel`)

Goal: update `CreatorTasteModel` with EMA based on user selections.

#### Tasks

1. Implement service `applySelectionToTasteModel(...)`
  - deterministic given stored inputs
2. Log selection mapping between:
  - selected `ThumbnailVariantType`
  - brief fields and/or observed rendering attributes captured at generation time
3. Update taste model via EMA with `alpha=0.3`
  - `new = (1-alpha)*old + alpha*observed`
4. Implement selection signal rules exactly (doc semantics)
  - archetype lock rule after 3 consistent selections:
    - if same archetype selected 3 times in a row:
      - lock archetype with high confidence
      - stop exploring alternative archetypes in future generation
  - abandonment signals:
    - if user abandons the selection screen:
      - log abandonment rate per archetype
      - do not penalize specific variants directly
  - explicit overrides:
    - if `source=explicit_pref`, learning loop must not touch those dimensions

#### DB models you will need (if not already present)

1. `ThumbnailSelectionEvent` exists from Phase 0 scaffolding.
2. You will likely need a “taste model update history” table:
  - `beforeParams`, `afterParams`
  - selection mapping evidence used for EMA update
  - timestamp and reason

#### Acceptance criteria

1. Learning-loop update is deterministic and auditable.
2. Explicit override dimensions remain immutable.
3. Archetype lock triggers exactly after the 3rd consecutive match.

---

## Cross-cutting implementation requirements (must-have)

1. Hard caps:
  - analyze max 20 reference thumbnails per creator per scrape
2. Permanent caching:
  - never re-analyze the same reference thumbnail under the same analysis schema version
3. Retryability and boundary failures:
  - quota/backoff for YouTube
  - vision call failures must not cause silent corruption
4. Observability:
  - every scrape job must persist stage/status/progress/error summary
5. Offline taste model:
  - analyzer + aggregation must only use cached S3 images and cached analysis

---

## Recommended build order (to minimize rework)

1. YouTube connection persistence
2. `POST /api/v1/creator/channel/connect`
3. Worker: channel scrape job to download thumbnails
4. Vision analyzer + caching
5. Taste model aggregation
6. Learning-loop service + selection event logging

---

## Test plan (what to verify during implementation)

### Connect endpoint tests

1. Connect returns quickly.
2. Connection record exists for `userId`.
3. Enqueues scrape job.

### Channel scrape job tests

1. Downloads up to 20 thumbnails.
2. Stores S3 keys in DB.
3. Repeated scrapes respect “one per week” rule.
4. Quota errors trigger exponential backoff retries.

### Vision analyzer tests

1. Analyzer output is valid JSON and passes Zod validation.
2. Invalid analyzer output triggers skip or fail with clear error.
3. Cached analyses are not recomputed for same schema version.

### Taste aggregation tests

1. Recency weighting matches Option A exactly.
2. Dominant palette selection returns top 5 buckets deterministically.
3. “No custom thumbnails” down-weight changes outputs predictably.

### Learning-loop tests

1. EMA updates with alpha=0.3 match formula exactly.
2. Archetype lock triggers after 3 consecutive selections.
3. Explicit override dimensions remain unchanged after further selections.

---

## Open product parameters (TBD)

1. Minimum valid analysis threshold
  - default recommendation: “always create taste model after successful ingestion even if confidence is low”
2. Palette quantization bucket size
  - default recommendation: RGB step = 16

