# S3 download flow and ENOTFOUND troubleshooting

## When the video is downloaded from S3

1. **Prepare-frames** (after upload): When the user completes upload, `POST /api/projects/[id]/upload-complete` verifies the object in S3 (HeadObject), sets `project.sourceStorageKey`, then enqueues a **prepare-frames** job. The worker runs `runPrepareFramesStage(projectId)`, which calls `getProjectVideoPath(projectId, storageKey)` → **download from S3** if not in local cache, then extracts candidate frames.

2. **Job pipeline** (when user starts “repurposing”): When the user creates a job, the worker runs the pipeline. The first stage is **ingest** (`runIngestStage(jobId)`), which needs the source video. It calls `getProjectVideoPath(project.id, project.sourceStorageKey)` → **download from S3** if not in local cache, then runs ffprobe for duration.

3. **Other stages** that need the video (transcription, clips, resolve-thumbnail-frames, etc.) also use `getProjectVideoPath()`, so they reuse the same cached file if it’s already on disk.

So the first time the worker needs the video (either in prepare-frames or in ingest), it downloads it via `lib/storage.downloadToFile()` and caches it under `REPURPO_CACHE_DIR` (default `.repurpo-cache/videos/<projectId>/source.<ext>`).

## Code path (GetObject)

- **Entry**: `worker/stages/ingest.ts` or `worker/stages/prepare-frames.ts` (and others) → `getProjectVideoPath(projectId, storageKey)` in `lib/video-cache.ts`.
- **Cache**: If the file already exists at the cache path, it’s returned immediately (no S3 call).
- **Download**: Otherwise `lib/video-cache.ts` calls `downloadToFile({ key: storageKey, destinationPath: cachePath })` in `lib/storage.ts`.
- **S3**: `lib/storage.ts` uses `@aws-sdk/client-s3` `GetObjectCommand` and `s3.send(command)`. The request goes to:
  - If `S3_ENDPOINT` is set: that endpoint, path-style.
  - If not: virtual-hosted URL `https://<S3_BUCKET>.s3.<S3_REGION>.amazonaws.com/<key>`.

So the hostname you see in the error (e.g. `repurpo-v1.s3.ap-south-2.amazonaws.com`) is `<S3_BUCKET>.s3.<S3_REGION>.amazonaws.com`.

## Error: `getaddrinfo ENOTFOUND repurpo-v1.s3.ap-south-2.amazonaws.com`

This means **DNS lookup for that hostname failed** in the process that made the request (usually the **worker** process).

- **Not** a wrong bucket/region/key: the URL is built from `S3_BUCKET` and `S3_REGION`; the object exists (upload-complete already did HeadObject from the API).
- So the failure is in the **environment** where the worker runs: that environment cannot resolve the S3 hostname.

Common causes:

1. **Worker runs on a different machine** (e.g. another server, container, or VPC) that:
   - Has no outbound DNS for `*.amazonaws.com`, or
   - Uses a different DNS server that doesn’t resolve AWS hostnames, or
   - Has no internet / is behind a firewall that blocks AWS.

2. **Intermittent DNS** (you see the error “very often” but not always): flaky DNS, rate limiting, or network issues. The code already retries with exponential backoff (6 attempts for downloads); if DNS fails every time in that environment, retries won’t help.

3. **Corporate proxy or DNS**: Some networks only allow certain domains; `*.s3.*.amazonaws.com` might be blocked or not resolvable.

## What to do

1. **Run the S3 GetObject test from the same environment as the worker**  
   From the **exact** machine and user that run the worker (and the same `.env`):

   ```bash
   npm run s3-get-object -- <projectId>
   ```

   Example for your project:

   ```bash
   npm run s3-get-object -- cmmrpwka70001xqecs4f7fh79
   ```

   This script prints `S3_BUCKET`, `S3_REGION`, and the effective request URL, then performs a GetObject. If it fails with ENOTFOUND there, the worker will fail there too.

2. **Check DNS from that environment**  
   On the same host where the worker runs:

   ```bash
   nslookup repurpo-v1.s3.ap-south-2.amazonaws.com
   # or
   dig repurpo-v1.s3.ap-south-2.amazonaws.com
   ```

   If this fails, fix DNS/network for that host (e.g. use a DNS server that resolves AWS, or open firewall for AWS).

3. **Ensure the worker uses the same .env as the API**  
   The worker loads `.env` from the **project root** (the directory containing `package.json`), so it gets the same env even when started with a different cwd. If you run the worker in a container or on another server, copy the same `S3_*` vars and ensure that environment can reach AWS.

4. **Optional: try path-style with an explicit endpoint**  
   If your network blocks virtual-hosted style but allows path-style, you can set:

   ```env
   S3_ENDPOINT=https://s3.ap-south-2.amazonaws.com
   ```

   and in `lib/storage.ts` the client already uses `forcePathStyle: true` when `S3_ENDPOINT` is set. Then the request URL becomes `https://s3.ap-south-2.amazonaws.com/<bucket>/<key>`. Only try this if you know path-style is allowed.

## Summary

| Step | Where | What |
|------|--------|------|
| Upload | Client → presigned URL | PUT to S3 |
| Verify | API (upload-complete) | HeadObject to S3 |
| Download | Worker (ingest / prepare-frames / etc.) | GetObject from S3 via `downloadToFile` → `getProjectVideoPath` |
| Cache | Worker / API | `.repurpo-cache/videos/<projectId>/source.<ext>` |

ENOTFOUND on the S3 hostname means the **worker’s** environment cannot resolve that host. Run `npm run s3-get-object -- <projectId>` and DNS checks from that same environment to confirm and fix network/DNS there.
