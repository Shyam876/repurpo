# Day 3 — Projects & Upload: Tasks for Reference

**Goal (from roadmap):** Create project, upload video to S3, list projects.

**Outcome:** User can create a project and upload a video; project appears in dashboard with source stored in S3.

---

## Current state (before Day 3)

- **Stack:** Next.js 14 (App Router), TypeScript, Prisma, Tailwind.
- **Auth:** NextAuth v5 setup in `auth.ts` with Google + Credentials; JWT sessions; `/dashboard` and `/project/*` are protected via `authorized` callback and `middleware.ts`.
- **DB:** Prisma with `User`, `Project`, `Job`, `JobOutput`, `CreditLedger`, `Account`, `Session`, `VerificationToken`.
- **Helpers:**
  - `lib/db.ts` — Prisma client.
  - `lib/auth-server.ts` — `requireAuth()` for API routes that need a logged-in user.
- **UI:**
  - `/dashboard` exists but only shows placeholder text “Your projects will appear here.”
  - `/login`, `/signup`, and layout header wiring are in place.
- **Env scaffolding:**
  - `.env.example` already includes S3, Redis, OpenAI, Anthropic, Stripe, and NextAuth env vars.

---

## Tasks to accomplish (in order)

### 1. Projects API (create + list)

**Goal:** Provide authenticated endpoints to create a project and list all projects for the current user.

**Endpoints:**

1. `POST /api/projects`
  - **Auth:** Required. Use `requireAuth()` (from `lib/auth-server.ts`) or `auth()` directly.
  - **Request body (JSON):**
    - `title?: string`
    - `sourceType: "upload" | "url"`
    - `sourceUrl?: string` (required when `sourceType === "url"`)
  - **Behavior:**
    - Get `session.user.id` from auth.
    - Validate body (minimal: `sourceType` is one of `"upload" | "url"`, and `sourceUrl` present when `sourceType === "url"`).
    - Create a `Project` via Prisma:
      - `userId: session.user.id`
      - `title` (optional)
      - `sourceType`
      - `sourceUrl` (for URL projects)
      - `status: "draft"`
    - Return the created project as JSON.
2. `GET /api/projects`
  - **Auth:** Required. Use `requireAuth()`.
  - **Query params (optional, for later):**
    - `cursor` or `page/limit` if you want pagination.
  - **Behavior:**
    - Get `session.user.id`.
    - `prisma.project.findMany({ where: { userId }, orderBy: { createdAt: "desc" } })`.
    - Return array of projects as JSON.
3. (Optional but useful) `GET /api/projects/[id]`
  - **Auth:** Required.
  - **Behavior:**
    - Get `session.user.id`.
    - Fetch project by `id`.
    - Ensure `project.userId === session.user.id`; otherwise 404 or 403.
    - Return project as JSON.

**Code pieces needed:**

- New route handler file: `app/api/projects/route.ts`
  - Exports `GET` and `POST` handlers.
- Optional: `app/api/projects/[id]/route.ts` with `GET` (and later `PATCH` if needed).
- Optional: shared validation (e.g. with Zod) in a `lib/validation/project.ts` module.

---

### 2. S3 upload plumbing (presigned URLs)

**Goal:** Allow the frontend to upload large video files directly to S3 (or S3-compatible storage) using presigned URLs, and store the resulting storage key on the `Project`.

**Env variables (from `.env.example`):**

- `S3_ENDPOINT` — optional custom endpoint (e.g. MinIO or R2).
- `S3_REGION` — e.g. `us-east-1`.
- `S3_BUCKET` — e.g. `repurpo-uploads`.
- `S3_ACCESS_KEY_ID`
- `S3_SECRET_ACCESS_KEY`
- `NEXT_PUBLIC_S3_UPLOAD_ENABLED` — feature flag for upload UI.

**Dependencies to add (if not installed yet):**

- `@aws-sdk/client-s3`
- `@aws-sdk/s3-request-presigner`

**Storage helper: `lib/storage.ts`**

- Create and export an S3 client using env vars.
- Export a helper like:
  - `getUploadUrl({ key, contentType }: { key: string; contentType: string })`
    - Returns `{ url }` for a presigned PUT, or `{ url, fields }` for presigned POST.

**Upload URL endpoint: `POST /api/projects/[id]/upload-url`**

- New route file: `app/api/projects/[id]/upload-url/route.ts`.
- **Auth:** Required (`requireAuth()`).
- **Request body (JSON):**
  - `fileName: string`
  - `contentType: string`
- **Behavior:**
  1. Get authenticated user.
  2. Load project by `id` and ensure it belongs to the user.
  3. Generate a unique storage key:
    - Example: `uploads/{userId}/{projectId}/{timestamp}-{fileName}`
  4. Use `getUploadUrl` to get a presigned URL for that key.
  5. Option A (simpler for MVP):
    - Immediately update `Project`:
      - `sourceType = "upload"`
      - `sourceStorageKey = key`
      - `status = "processing"` or keep `"draft"` until a job is created.
  6. Return JSON:
    - `{ uploadUrl, storageKey }` (and extra fields if using POST-based uploads).

**Notes / options:**

- You can choose **presigned PUT** (easier) or **presigned POST** (more flexible); the build spec is fine with either.
- Keep this route **server-only** (no client bundling of S3 credentials).

---

### 3. Dashboard UI: list projects + “New project” flow

**Goal:** On `/dashboard`, show the user’s projects and provide an entry point to create a new project and jump into its detail/upload page.

**Page:** `app/dashboard/page.tsx`

**Changes needed:**

1. **Fetch and display projects**
  - Convert the dashboard from a static placeholder to a server component that:
    - Either directly calls Prisma:
      - `const projects = await prisma.project.findMany({ where: { userId: session.user.id }, orderBy: { createdAt: "desc" } });`
    - Or calls `GET /api/projects` using `fetch` with `cache: "no-store"`.
  - Render:
    - Empty state when no projects exist.
    - List or table when projects exist:
      - Show `title ?? "Untitled project"`, `status`, and `createdAt`.
      - Link each row to `/project/[id]`.
2. **“New project” button / creation**
  - At the top of the dashboard, add a primary button:
    - Option A — navigate to `/project/new` (a dedicated creation page).
    - Option B — use a server action or inline form that:
      - Posts to `POST /api/projects` with a default payload like `{ sourceType: "upload" }`.
      - Redirects to `/project/{newProject.id}` on success.
  - For Day 3, simplest is:
    - “New project” server action that:
      - Requires auth.
      - Creates a draft upload-based project.
      - Redirects to `/project/[id]`.

**Optional extras:**

- Allow user to enter an initial `title` when creating a project.
- Show a simple badge or pill for project `status` (e.g. draft / processing / ready / failed).

---

### 4. Project detail page with upload UI

**Goal:** Let the user upload a video file for a specific project and see its upload status.

**Route:** `app/project/[id]/page.tsx`

**Requirements:**

1. **Load and authorize project**
  - Fetch the current session with `auth()`.
  - Use Prisma (or `GET /api/projects/[id]`) to load the project by `id`.
  - Ensure `project.userId === session.user.id`; otherwise:
    - Return a 404 or redirect to `/dashboard`.
2. **UI states**
  - **If `project.sourceStorageKey` is not set** (no upload yet):
    - Render:
      - File input (`<input type="file" accept="video/*" />`).
      - A “Upload” button or auto-start upload when user selects a file.
  - **If `project.sourceStorageKey` is set**:
    - Show a simple “Video uploaded” state, including:
      - Optional display of file name (if you store it in a separate field later).
      - Status text (“Ready for processing”, etc.).
3. **Upload flow (client-side logic)**
  - On file selection:
  1. Read `file.name` and `file.type`.
  2. `POST` to `/api/projects/[id]/upload-url` with `{ fileName, contentType }`.
  3. Receive `{ uploadUrl, storageKey }`.
  4. Perform a `fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } })`.
  5. On success:
    - Either rely on the upload-url route having already set `sourceStorageKey`, or
    - Call another API (`PATCH /api/projects/[id]`) to set `sourceStorageKey` and update status.
    - Trigger a UI refresh (`router.refresh()` in a client component).
    ow basic loading and error messages:
    “Requesting upload URL…”
    “Uploading {file.name}…”
    “Upload complete” / error text.
4. **(Optional) PATCH endpoint**
  - If the upload-url route does not update the project itself:
    - Add `PATCH /api/projects/[id]` to write `sourceStorageKey` after the client confirms upload.

---

### 5. Optional UX and safety improvements

These are not strictly necessary for Day 3 to be “done” but are good stretch tasks:

1. **File validation**
  - On the client, before requesting an upload URL:
    - Enforce max size (e.g. 2 GB for now).
    - Restrict mime types to common video formats (`video/mp4`, `video/quicktime`, etc.).
2. **Better status usage**
  - For Day 3:
    - `status = "draft"` when project is first created.
    - Optionally set `status = "processing"` when upload is confirmed and a job is created (Day 4).
  - For now, Day 3 only needs the “draft” state plus an indication that a video exists (`sourceStorageKey` not null).
3. **Empty and error states**
  - Dashboard:
    - “You have no projects yet” with a prominent “New project” button.
  - Project detail:
    - Show an error message if:
      - Upload URL fetch fails.
      - S3 upload fails.
      - Project is not found or unauthorized.

---

## Suggested order to implement Day 3

1. **Implement Projects API**
  - `app/api/projects/route.ts` (`GET` + `POST`).
  - Optional `app/api/projects/[id]/route.ts` (`GET`).
2. **Wire dashboard to Projects API**
  - Fetch and render project list.
  - Add “New project” flow redirecting to `/project/[id]`.
3. **Implement S3 storage helper and upload-url route**
  - `lib/storage.ts`.
  - `app/api/projects/[id]/upload-url/route.ts`.
4. **Build project detail + upload UI**
  - `app/project/[id]/page.tsx`.
  - Client-side upload flow using presigned URL.
5. **(Optional) Add PATCH endpoint and UX polish**
  - `PATCH /api/projects/[id]` if needed.
  - Loading, error, and empty states.

---

## References

- Roadmap: `docs/ROADMAP_14_DAYS.md` (Day 3 — Projects & upload).
- Build spec: `docs/BUILD_SPEC.md` (Projects and job management, upload flow).
- MVP scope: `docs/MVP_1.0_SCOPE_REFERENCE.md` (MVP workflow and outputs).

