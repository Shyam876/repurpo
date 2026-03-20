/**
 * Manual BullMQ enqueue helper for stuck ChannelScrapeJob rows.
 *
 * Usage:
 *   npm run worker-enqueue-channel-scrape -- <channelScrapeJobId>
 *
 * (We don't add it to package.json to keep changes minimal; run the script via ts-node instead if needed.)
 */
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

import { prisma } from "../lib/db";
import { jobsQueue, JOB_NAME_CHANNEL_SCRAPE } from "../lib/queue";

async function main() {
  const arg = process.argv[2];
  const channelScrapeJobId = typeof arg === "string" ? arg.trim() : "";
  if (!channelScrapeJobId) {
    throw new Error("Missing channelScrapeJobId argument");
  }

  if (!jobsQueue) {
    throw new Error("jobsQueue is disabled (REDIS_URL missing in env for this process)");
  }

  const job = await prisma.channelScrapeJob.findUnique({
    where: { id: channelScrapeJobId },
    select: { id: true, status: true, error: true },
  });

  if (!job) {
    throw new Error(`ChannelScrapeJob not found: ${channelScrapeJobId}`);
  }

  console.log("[enqueue-channel-scrape] enqueueing:", { channelScrapeJobId, status: job.status, error: job.error });

  // BullMQ enforces uniqueness by `jobId`. When re-adding the same ChannelScrapeJobId,
  // we must use a fresh bull jobId so the worker definitely receives it again.
  const bullmqJobId = `${channelScrapeJobId}-manual-${Date.now()}`;

  await jobsQueue.add(
    JOB_NAME_CHANNEL_SCRAPE,
    { channelScrapeJobId },
    { jobId: bullmqJobId }
  );

  console.log("[enqueue-channel-scrape] done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

