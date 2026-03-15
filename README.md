# Repurpo.AI

**Upload a video → get a ready-to-publish kit.** Titles, shorts, thumbnails, captions, tags, and posters — in minutes.

## Docs

- [MVP 1.0 Scope](./docs/MVP_1.0_SCOPE_REFERENCE.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [Build spec & tech stack](./docs/BUILD_SPEC.md)
- [14-day roadmap](./docs/ROADMAP_14_DAYS.md)
- [DB setup](./docs/DB_SETUP.md)

## Setup

### Prerequisites

- Node.js 18+
- PostgreSQL (local or [Neon](https://neon.tech) / [Supabase](https://supabase.com))
- Redis (for job queue; local or [Upstash](https://upstash.com))
- S3-compatible storage (for uploads)

### Install

```bash
npm install
```

### Environment

Copy `.env.example` to `.env` and fill in at least:

```bash
cp .env.example .env
# Set DATABASE_URL to your Postgres connection string
```

### Database

For **local Postgres**, use `?sslmode=disable` in `DATABASE_URL`. For **Neon/Supabase**, use `?sslmode=require`.

```bash
npm run db:push
# or, for migrations: npm run db:migrate
```

### Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Job worker (optional)

To process repurposing jobs (create project → upload → create job), run the BullMQ worker in a separate terminal. Requires in `.env`:

- `REDIS_URL`, `DATABASE_URL`
- S3 vars (`S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, etc.) for uploads and outputs
- FFmpeg on PATH (or `FFMPEG_PATH` / `FFPROBE_PATH`) for ingest and clips
- Transcription and analysis API keys per your chosen providers (see `.env.example`)

```bash
npm run worker
```

Keep this process running while using the app so jobs move from *queued* → *analyzing* → *generating* → *completed*.

## Scripts

| Command        | Description              |
|----------------|--------------------------|
| `npm run dev`  | Start Next.js (Turbopack)|
| `npm run build`| Production build         |
| `npm run start`| Start production server  |
| `npm run worker` | Run job queue worker (needs Redis) |
| `npm run lint` | Run ESLint               |
| `npm run db:push`   | Push Prisma schema to DB |
| `npm run db:migrate`| Create migration         |
| `npm run db:studio` | Open Prisma Studio    |

## Roadmap

We're following the [14-day roadmap](./docs/ROADMAP_14_DAYS.md). Day 1 = foundation (this repo).
