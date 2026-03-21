# API authentication (v1 thumbnails & creator endpoints)

## Web app (current)

Route handlers under `/api/v1/...` use **NextAuth session cookies** via `auth()` / `requireAuth()` — the same login as the dashboard and project pages.

The Word spec mentions **Bearer** tokens; for this deployment, **browser clients** authenticate with the **session** established at login (no `Authorization` header required).

## Machine / external clients

There is **no** first-class API key per user yet. Options:

1. Run requests with a **session cookie** copied from a logged-in browser (fragile).
2. Add a future **`Authorization: Bearer <token>`** path (e.g. OAuth access token or PAT) — not implemented in Phase 4.

## Internal operators

Structured logs for thumbnail pipeline events use the prefix **`[thumbnail-obs]`** (see `lib/observability/thumbnail-events.ts`). Point log drains / alerts at these lines for monitoring job failures and scrapes.
