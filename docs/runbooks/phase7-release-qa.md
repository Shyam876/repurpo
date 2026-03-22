# Phase 7 — Release QA (quick runbook)

Use after **Phase 6 UI** and **internal tools** are deployed.

## Env

- `INTERNAL_TOOLS_ENABLED=true` **or** `INTERNAL_TOOLS_EMAILS` — required for `/internal/taste-history`.
- Thumbnail flags: see `docs/TESTING_full_stack_checklist.md` §7.

## Smoke

1. **Cold start** — New user (no `creator_taste_rows`): dashboard shows **thumbnail style picker** with **5 visual tiles**, **skip**, and **channel scrape** banner when a scrape job is `queued`/`scraping`.
2. **Settings** — `/dashboard/settings`: save **explicit prefs** → `GET` taste shows `source: explicit_pref`; generate thumbnails → selection-based learning does **not** overwrite (coarse rule).
3. **Reset** — `Reset to channel baseline` → taste matches scrape after reset.
4. **Rescrape** — `Refresh channel style` → second click within 7 days → **429** + message.
5. **Oscillation** — After 10 varied selections with ≥4 archetypes → `learning_paused` + copy on project + settings.
6. **Internal history** — `/internal/taste-history` lists rows with before/after JSON.

## Automated

```bash
npx tsc --noEmit
npm run lint
```

Full checklist: `docs/TESTING_full_stack_checklist.md`.
