# Day 2 — Auth: Tasks for Reference

**Goal (from roadmap):** Sign-in / sign-up, protected routes, user in DB.

- NextAuth.js (Auth.js) with Google OAuth + credentials (email/password).
- Prisma adapter: sync `User` and `Account` / `Session` if using DB sessions.
- Middleware: protect `/dashboard`, `/project/*`; redirect unauthenticated to `/login`.
- Pages: `/login`, `/signup`, `/dashboard` (empty or placeholder).
- `GET /api/auth/session` or use `getServerSession` in API/layouts.

**Outcome:** User can sign up/in; dashboard is protected; user record exists in Postgres.

---

## Current state (before Day 2)

- **Done (Day 1):** Next.js 14, TypeScript, Tailwind, Prisma with `User`, `Project`, `Job`, `JobOutput`, `CreditLedger`; `.env.example` with `NEXTAUTH_*`, `GOOGLE_*`; placeholder `/login`, `/dashboard`; no `/signup`; no `app/project/*` yet.
- **Not done:** NextAuth not installed; no `Account` / `Session` / `VerificationToken` in schema; no auth API route; no middleware; no real sign-in/sign-up UI.

---

## Tasks to accomplish (in order)

### 1. Add NextAuth + Prisma adapter

- Install: `next-auth@5` (Auth.js v5) and `@auth/prisma-adapter`.
- In `prisma/schema.prisma`, add the **NextAuth/Prisma adapter models**: `Account`, `Session`, `VerificationToken` (use the [Prisma adapter schema](https://authjs.dev/reference/adapter/prisma#schema) so they match exactly).
- Keep existing `User` fields; add any adapter-required fields if the official schema has them (e.g. `accounts`, `sessions` relations).
- Run `prisma generate` and `prisma db push` (or a migration).

### 2. Auth API route and config

- Create **Auth.js config** (e.g. `lib/auth.ts` or `auth.ts` at project root):
  - Use **PrismaAdapter** with your Prisma client.
  - **Providers:**
    - **Google** (from `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
    - **Credentials** (email/password: validate and find/create user in DB; use something like bcrypt for password hashing).
  - **Session:** strategy `"database"` if you use DB sessions, or `"jwt"` (no Session table needed).
  - **Callbacks:** ensure `session.user.id` (and any other needed fields) are set.
- Expose Auth.js in the app:
  - **App Router:** add **Route Handler** `app/api/auth/[...nextauth]/route.ts` that exports `GET` / `POST` handlers from Auth.js.

### 3. Credentials sign-up (email/password)

- **Option A – separate signup API:**
  - `POST /api/auth/signup`: body `{ email, password, name? }`.
  - Hash password (e.g. bcrypt), create `User` in Prisma (and optionally `Account` if you want to link credentials to Account).
  - Then either redirect to sign-in or sign the user in by calling Auth.js’s sign-in from the API.
- **Option B – credentials provider only:**
  - In the Credentials provider, “sign up” by creating the user if they don’t exist (e.g. first-time email/password).
  - You still need a way to collect password on sign-up (see “Sign-up page” below).
- Store **hashed passwords** somewhere: either a new `User.passwordHash` column or a dedicated table linked to `User`; the Prisma adapter’s `User` model can be extended.

### 4. Middleware (protected routes)

- Add `middleware.ts` at the **project root** (next to `app/`).
- Use Auth.js’s middleware helper to protect routes:
  - Protect `/dashboard` and `/project/*`.
  - Redirect unauthenticated users to `/login` (and optionally set `callbackUrl` so they return after login).
- Allow public access to `/`, `/login`, `/signup`, `/api/auth/*`, and static assets.

### 5. Login page

- **`/login`:**
  - “Sign in with Google” button → `signIn("google", { callbackUrl: "/dashboard" })`.
  - Email/password form → `signIn("credentials", { email, password, callbackUrl: "/dashboard" })`.
  - Link to `/signup` for new users.
  - Use `getServerSession` in the page (or layout) to redirect already-signed-in users to `/dashboard`.

### 6. Sign-up page

- **`/signup`:**
  - Form: email, password, optional name.
  - Submit → call your sign-up API (if you use Option A) or a server action that creates the user and then signs them in.
  - After success → redirect to `/dashboard` (or `/login` with a “confirm your email” message if you add email verification later).
  - Link to `/login` for existing users.

### 7. Dashboard (protected, optional session display)

- **`/dashboard`:**
  - Keep it as a simple placeholder.
  - In the layout or page, use `getServerSession()` (or `auth()`) to get the session; show user name/email and a “Sign out” button.
  - Middleware already ensures only authenticated users reach this page.

### 8. Session in API and layout

- **API routes:** For any route that needs the current user, use `getServerSession(authOptions)` (or Auth.js v5’s `auth()`) and return 401 if there’s no session.
- **Layout:** Optionally use the same in a layout to pass user to the UI (e.g. header with “Sign out”).

### 9. Environment and Google

- **`.env`:**
  - `NEXTAUTH_SECRET` (e.g. `openssl rand -base64 32`).
  - `NEXTAUTH_URL` (e.g. `http://localhost:3000`).
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` from [Google Cloud Console](https://console.cloud.google.com/apis/credentials) (OAuth 2.0 client for web).

---

## Suggested order to implement

| # | Task | Notes |
|---|------|--------|
| 1 | Add `Account`, `Session`, `VerificationToken` to Prisma + install NextAuth & adapter | Required for DB sessions; if you use JWT-only you can skip Session table but adapter is still useful for User/Account. |
| 2 | Auth config + `app/api/auth/[...nextauth]/route.ts` | Single source of truth for providers and callbacks. |
| 3 | Extend `User` (e.g. `passwordHash`) + sign-up API or logic | Needed for credentials sign-up. |
| 4 | Middleware for `/dashboard` and `/project/*` | So protected routes redirect to `/login`. |
| 5 | Login page (Google + credentials) | Uses `signIn()`. |
| 6 | Sign-up page + wiring to sign-up API/action | Creates user and optionally signs in. |
| 7 | Dashboard: session + sign out | Confirms protection and session. |

---

## Design choice: session strategy

- **Database sessions:** Use Prisma adapter with `session: { strategy: "database" }`. Sessions stored in `Session` table; good for revoking sessions and multi-device.
- **JWT sessions:** Use `strategy: "jwt"` and no `Session` table. Simpler and works well with serverless; session content is in the token.

**Quick path:** Do **1 → 2 → 4 → 5** first (Google + middleware + login) to get “sign in with Google and protected dashboard” working, then add **3, 6, 7** for email/password sign-up and dashboard session UI.

---

*References: [ROADMAP_14_DAYS.md](./ROADMAP_14_DAYS.md), [MVP_1.0_SCOPE_REFERENCE.md](./MVP_1.0_SCOPE_REFERENCE.md), [BUILD_SPEC.md](./BUILD_SPEC.md).*
