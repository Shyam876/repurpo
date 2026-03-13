# Database setup (Day 1)

## 1. Postgres

- **Local:** Install Postgres and ensure it’s running. Create a database: `createdb repurpo`
- **Hosted:** Create a project on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and copy the connection string.

## 2. Connection string in `.env`

Set `DATABASE_URL` in `.env`:

- **Local Postgres (no TLS):** use `?sslmode=disable`  
  Example: `postgresql://postgres:postgres@localhost:5432/repurpo?sslmode=disable`
- **Neon / Supabase:** use `?sslmode=require` (or the URL they give you, which usually includes SSL).

If you see **"server does not support TLS"**, your URL is asking for TLS while your local server doesn’t use it — switch to `?sslmode=disable` for local.

## 3. Apply schema

From the project root:

```bash
# Option A: Push schema (no migration history; good for quick local setup)
npm run db:push

# Option B: Run migrations (keeps history; use for production)
npm run db:migrate
```

For a fresh DB, both create the same tables. Use **Option B** if you want a clean migration history (we’ve added `prisma/migrations/20250311000000_init`).

## 4. Verify

```bash
npm run db:studio
```

Opens Prisma Studio at http://localhost:5555. You should see tables: **User**, **Project**, **Job**, **JobOutput**, **CreditLedger**.

## Tables (reference)

| Table          | Purpose                                      |
|----------------|----------------------------------------------|
| User           | Auth, `creditBalance`                        |
| Project        | One source video per project                 |
| Job            | One pipeline run (config, status)           |
| JobOutput      | Outputs per job (type, platform, payload)    |
| CreditLedger   | Credit history (purchase, deduction, refund) |

## Schema vs requirements

- **User & auth:** Covers sign-in/sign-up and credits. When we add NextAuth with DB sessions (Day 2), we may add `Account`, `Session`, `VerificationToken` via Prisma adapter.
- **Project:** `sourceStorageKey` / `sourceUrl` cover S3 + references; `sourceType` = `upload` \| `url`; `status` = draft \| processing \| ready \| failed.
- **Job:** `config` (platforms, outputTypes), credit fields, status flow. Index on `projectId` for listing jobs by project.
- **JobOutput:** One row per (job, outputType, platform); `payload` for refs/JSON, `userEditedPayload` for user overrides.
- **CreditLedger:** Audit trail for balance changes; indexed by `userId`.
- **Pricing:** MVP can use env or a small config; add a `Pricing` table later (Day 10) if we want DB-driven rates.
