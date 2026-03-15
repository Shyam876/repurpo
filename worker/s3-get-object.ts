/**
 * Test S3 GetObject from the same process/env as the worker.
 * Use to verify connectivity when you see getaddrinfo ENOTFOUND for the S3 host.
 *
 * Usage:
 *   npx ts-node --project tsconfig.worker.json -r dotenv/config worker/s3-get-object.ts <projectId>
 *   npx ts-node --project tsconfig.worker.json -r dotenv/config worker/s3-get-object.ts --key <storageKey>
 *
 * Example (project from your DB):
 *   npm run s3-get-object -- cmmrpwka70001xqecs4f7fh79
 */
import { prisma } from "../lib/db";
import { downloadToFile, getS3RequestUrl } from "../lib/storage";
import { mkdtemp, rm } from "fs/promises";
import path from "path";
import os from "os";

const BUCKET = process.env.S3_BUCKET;
const REGION = process.env.S3_REGION ?? "us-east-1";
const ENDPOINT = process.env.S3_ENDPOINT;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let key: string | null = null;

  if (args[0] === "--key" && args[1]) {
    key = args[1];
  } else if (args[0] && !args[0].startsWith("--")) {
    const projectId = args[0];
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, title: true, sourceStorageKey: true },
    });
    if (!project) {
      console.error("Project not found:", projectId);
      process.exit(1);
    }
    if (!project.sourceStorageKey) {
      console.error("Project has no sourceStorageKey.");
      process.exit(1);
    }
    key = project.sourceStorageKey;
    console.log("Project:", project.id, project.title ?? "(no title)");
  }

  if (!key) {
    console.error("Usage: worker/s3-get-object.ts <projectId>");
    console.error("   or: worker/s3-get-object.ts --key <storageKey>");
    process.exit(1);
  }

  console.log("\nS3 config (from env):");
  console.log("  S3_BUCKET:", BUCKET ?? "(not set)");
  console.log("  S3_REGION:", REGION);
  console.log("  S3_ENDPOINT:", ENDPOINT ?? "(not set, using virtual-hosted URL)");
  const requestUrl = getS3RequestUrl(key);
  console.log("  Effective request URL:", requestUrl);
  console.log("  Key:", key);

  if (!BUCKET) {
    console.error("S3_BUCKET is not set. Set it in .env.");
    process.exit(1);
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repurpo-s3-test-"));
  const destPath = path.join(tmpDir, "video.mp4");

  try {
    console.log("\nDownloading (GetObject) to temp file...");
    await downloadToFile({ key, destinationPath: destPath });
    console.log("OK: Download succeeded.");
  } catch (err) {
    console.error("FAIL: Download failed.");
    console.error(err instanceof Error ? err.message : String(err));
    if (err && typeof err === "object" && "code" in err) {
      console.error("  code:", (err as { code: string }).code);
    }
    process.exit(1);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

main();
