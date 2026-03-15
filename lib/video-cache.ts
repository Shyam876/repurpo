/**
 * Persistent local cache for project source video (one video per project).
 * Download from S3 once, reuse from disk for all processing (worker + preview API).
 * Uses REPURPO_CACHE_DIR or .repurpo-cache in cwd. On S3 download failure after retries,
 * uses stale cached file if present so ENOTFOUND does not surface to the user.
 */
import { mkdir, access } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { downloadToFile } from "./storage";

const CACHE_DIR = process.env.REPURPO_CACHE_DIR ?? path.join(process.cwd(), ".repurpo-cache");
const VIDEOS_SUBDIR = "videos";

/** In-flight download per projectId to avoid duplicate concurrent downloads. */
const downloadLocks = new Map<string, Promise<string>>();

function getExt(storageKey: string): string {
  const base = path.basename(storageKey);
  const ext = path.extname(base);
  return ext || ".bin";
}

function getCachePath(projectId: string, storageKey: string): string {
  const ext = getExt(storageKey);
  return path.join(CACHE_DIR, VIDEOS_SUBDIR, projectId, `source${ext}`);
}

/**
 * Returns the local path to the project's source video. If not in cache, downloads from S3
 * (with retries) and stores in cache. If download fails after retries and a stale cached file
 * exists from a previous run, returns that path and logs a warning so ENOTFOUND is not surfaced.
 */
export async function getProjectVideoPath(
  projectId: string,
  storageKey: string
): Promise<string> {
  const cachePath = getCachePath(projectId, storageKey);
  const cacheDir = path.dirname(cachePath);

  if (existsSync(cachePath)) {
    return cachePath;
  }

  const existingLock = downloadLocks.get(projectId);
  if (existingLock) {
    return existingLock;
  }

  const promise = (async (): Promise<string> => {
    if (existsSync(cachePath)) {
      return cachePath;
    }
    await mkdir(cacheDir, { recursive: true });
    try {
      await downloadToFile({ key: storageKey, destinationPath: cachePath });
      return cachePath;
    } catch (err) {
      if (existsSync(cachePath)) {
        console.warn(
          `[video-cache] S3 download failed for project ${projectId}, using existing cached file.`,
          err instanceof Error ? err.message : String(err)
        );
        return cachePath;
      }
      const anyStale = await findStaleCacheInDir(cacheDir);
      if (anyStale) {
        console.warn(
          `[video-cache] S3 download failed for project ${projectId}, using stale cached file: ${anyStale}`,
          err instanceof Error ? err.message : String(err)
        );
        return anyStale;
      }
      throw err;
    }
  })();

  downloadLocks.set(projectId, promise);
  try {
    return await promise;
  } finally {
    downloadLocks.delete(projectId);
  }
}

async function findStaleCacheInDir(dir: string): Promise<string | null> {
  try {
    const { readdir } = await import("fs/promises");
    const names = await readdir(dir);
    for (const name of names) {
      if (name.startsWith("source")) {
        const p = path.join(dir, name);
        try {
          await access(p);
          return p;
        } catch {
          // skip
        }
      }
    }
  } catch {
    // dir may not exist
  }
  return null;
}
