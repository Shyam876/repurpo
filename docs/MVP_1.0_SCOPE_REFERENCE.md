# Repurpo.AI — MVP 1.0 Scope & Reference

**Product:** AI-powered content team for creators.  
**MVP tagline:** Upload a video → get a ready-to-publish kit in minutes.

---

## 1. Primary target

- **Audience:** YouTubers (long-form video creators).
- **Content focus:** We target **top 5 content areas** for MVP. These drive volume and have clear patterns for titles, thumbnails, and clips.

### Top 5 content areas (MVP focus)

| # | Content area | Why target | Example outputs |
|---|--------------|------------|-----------------|
| 1 | **Education / How-to / Tutorials** | High volume, clear structure (intro → steps → outro), easy to clip “tips”. | Shorts from key steps, chapter-based clips, “learn X in 60s”. |
| 2 | **Commentary / Reviews** | Strong opinions and hooks; viral moments are predictable. | Hook clips, verdict clips, quote cards. |
| 3 | **Vlogs / Day-in-the-life** | Emotional peaks, B-roll; good for reels and teasers. | Best moments, vertical reels, poster-style thumbnails. |
| 4 | **Tech / Product** | Demo moments, comparisons, “vs” content; thumbnail and title formulas work well. | Comparison clips, feature highlights, spec callouts. |
| 5 | **Finance / Business / Side hustle** | High intent; titles and thumbnails are very formulaic; great for LinkedIn + YouTube. | Key takeaways, number hooks, “how I made X” clips. |

*We will tune prompts, templates, and clip logic for these five first; expansion to more niches later.*

---

## 2. MVP workflow (single flow)

**One sentence:** User uploads one video, selects platforms and outputs, then receives a **ready-to-publish kit** they can accept, edit, or reject piece by piece.

### High-level steps

1. **Upload** — User uploads a long-form video (file or link).
2. **Analyze** — We transcribe, detect chapters, identify hooks/moments, extract key frames.
3. **Configure** — User selects:
   - Which **platforms** they want assets for (YouTube, Instagram, TikTok, LinkedIn, Facebook, etc.).
   - Which **outputs** they want (edits, shorts, titles/descriptions, captions/tags, thumbnails, posters).
4. **Generate** — We produce all selected outputs; user sees progress.
5. **Review & decide** — For each output, user can **take our suggestion**, **edit**, or **skip**.
6. **Export / Publish** — Download kit (ZIP or per-asset) or one-click publish where we support it.

---

## 3. What’s in the “ready-to-publish kit” (everything we can include in MVP)

### 3.1 Video edits (suggestions user can accept or reject)

- **Suggested cuts**
  - Dead air / long pauses.
  - Repeated phrases, “ums”, filler.
  - Tangents that don’t serve the main point (with option to keep).
- **Pacing suggestions**
  - Moments to tighten (e.g. “cut 0:45–1:02”).
  - Suggested jump cuts or B-roll insert points.
- **Enhancement suggestions**
  - Where to add lower-thirds (name, topic).
  - Intro/outro segments (if user has templates).
  - Caption placement / style suggestions.
- **Implementation**
  - We **do not** re-encode the full video in MVP; we output an **edit decision list (EDL)** or **suggestions list** (timestamps + type of edit) so the user can apply in their editor or in a future “apply edits” feature.

*User can take or not take each suggestion; all optional.*

---

### 3.2 Shorts / clips

- **Auto-detected clips**
  - By chapter (each chapter → one short).
  - By “moment” (high energy, hook, key insight, punchline).
  - Target duration: e.g. 30–60s for Reels/Shorts/TikTok; 1–2 min for LinkedIn if selected.
- **Per clip we provide**
  - Trimmed video (or export instructions).
  - Vertical (9:16) and optionally square (1:1) for different platforms.
  - Platform-specific caption file (e.g. SRT) and hook text.
- **Platform mapping (user chooses platforms)**
  - **YouTube Shorts** — 9:16, ≤60s, captions, Shorts-optimized title/description.
  - **Instagram Reels** — 9:16, captions, first-line hook, hashtag set.
  - **TikTok** — 9:16, captions, hook, trending sound suggestion (optional).
  - **LinkedIn** — 1:1 or 9:16, professional tone, no music by default, caption + headline.
  - **Facebook** — 1:1 or 9:16, caption, CTA.
- **User control**
  - Select which detected clips to generate.
  - Edit in/out points.
  - Choose platforms per clip (e.g. this one only for LinkedIn).

---

### 3.3 Titles and descriptions

- **Titles**
  - Multiple variants (e.g. 3–5) optimized for CTR:
    - Curiosity-driven.
    - Benefit / outcome-driven.
    - Number / list (“5 ways…”).
    - Question-based.
  - Per platform if user selected multiple (e.g. YouTube vs LinkedIn).
  - Character limits respected (e.g. YouTube ~60 chars for display).
- **Descriptions**
  - Long description (YouTube): summary, chapters list, links placeholder, CTA.
  - Short description for social posts (Instagram, LinkedIn, Facebook).
  - Optional: first comment draft (for YouTube).
- **User control**
  - Accept one, edit, or write own; we keep suggestions for reference.

---

### 3.4 Captions and tags

- **Captions**
  - Full transcript → timed captions (SRT/VTT) for main video.
  - Per short/clip: SRT for that segment.
  - Optional: style note (e.g. “bold keywords”, “all caps for emphasis”).
- **Tags**
  - YouTube: mix of broad + long-tail tags (limit 500 chars total).
  - Hashtags for Instagram/TikTok/LinkedIn (platform-appropriate count).
  - Keywords for SEO (for description and metadata).
- **User control**
  - Edit transcript before generating captions; add/remove tags; accept or reject sets.

---

### 3.5 Thumbnails

- **Generation**
  - Source: best frames (faces, high contrast, action) or user-uploaded image.
  - Multiple concepts (e.g. 3–5):
    - Different text overlays (curiosity, benefit, number, question).
    - Different styles (minimal, bold, face-focused, no text).
  - Sizes: YouTube (1280×720), and any other platform user selected.
- **Platform-specific (when user selects platforms)**
  - YouTube: 1280×720, high contrast, readable on mobile.
  - LinkedIn/Facebook: same or 1:1.91; professional look.
  - Custom size option for “other” (e.g. blog header).
- **User control**
  - Pick one, request more variants, upload own image to style.

---

### 3.6 Posters

- **Purpose**
  - Promote the video on social (e.g. “New video out”, “Premiere”, “Watch now”).
  - Not the thumbnail; more like a social card / banner.
- **Outputs**
  - Static poster (image) per platform:
    - Instagram post (1:1), story (9:16).
    - LinkedIn post (1:1 or 1.91:1).
    - Facebook (1:1 or 1.91:1).
    - Twitter/X card (2:1 or 1:1).
  - Optional: simple animated version (e.g. text + logo) for stories.
- **Content**
  - Title of video (or short headline).
  - Key visual from video or brand graphic.
  - CTA: “Watch now”, “Link in bio”, “New episode”, etc.
  - Brand colors/logo if user has set a brand kit.
- **User control**
  - Choose platforms → we generate one poster per platform; user can edit text or replace image.

---

## 4. Platform matrix (MVP)

| Output           | YouTube | Instagram | TikTok | LinkedIn | Facebook |
|-----------------|---------|-----------|--------|----------|----------|
| Video edits     | ✓       | —         | —      | —        | —        |
| Shorts/clips    | ✓ Shorts| ✓ Reels   | ✓      | ✓        | ✓        |
| Titles          | ✓       | ✓ (caption) | ✓   | ✓        | ✓        |
| Descriptions    | ✓       | ✓         | ✓      | ✓        | ✓        |
| Captions        | ✓       | ✓         | ✓      | ✓        | ✓        |
| Tags/hashtags   | ✓       | ✓         | ✓      | ✓        | ✓        |
| Thumbnails     | ✓       | —         | —      | ✓        | ✓        |
| Posters         | —       | ✓         | ✓      | ✓        | ✓        |

*User selects which platforms they’re publishing to; we only generate assets for those.*

---

## 5. User choices (configuration before generation)

- **Platforms:** Multi-select (YouTube, Instagram, TikTok, LinkedIn, Facebook).
- **Outputs:** Multi-select:
  - [ ] Video edit suggestions  
  - [ ] Shorts/clips  
  - [ ] Titles & descriptions  
  - [ ] Captions & tags  
  - [ ] Thumbnails  
  - [ ] Posters  
- **Optional (MVP if easy):**
  - Brand kit: primary color, logo URL, font preference (for thumbnails/posters).
  - Tone: “Professional” / “Casual” / “Edgy” (for copy).

---

## 6. Out of scope for MVP 1.0

- Full auto re-encode of edited video (we give suggestions/EDL only).
- Blog post / newsletter from video.
- Multi-language dubs or translated captions (can be v1.1).
- Analytics feedback loop (ingest performance data to improve suggestions).
- Collaboration (teams, approval workflows).
- Direct “publish to platform” (only download kit; publish manually).
- Podcast-only or audio-only flow (we start with video).

---

## 7. Success criteria (MVP)

- User can **upload one long-form video** and get a **complete kit** in one flow.
- Every output type is **actionable**: user can take, edit, or skip each item.
- **Platform selection** drives which assets are generated (no wasted work).
- **Top 5 content areas** have tuned logic so titles, thumbnails, and clip detection feel relevant.

---

## 8. File structure (for later build)

- Keep this doc as single source of truth; link from README.
- When we add specs: `docs/specs/` for API, data model, and UI flows.
- When we add backlog: `docs/BACKLOG.md` or tickets; reference this scope doc.

---

*Last updated: MVP 1.0 scope lock. Use this file for all “what’s in MVP” decisions.*
