import { prisma } from "../lib/db";

async function main() {
  const arg = process.argv[2];
  const id = typeof arg === "string" ? arg.trim() : "";
  if (!id) throw new Error("Missing channelScrapeJobId argument");

  const job = await prisma.channelScrapeJob.findUnique({
    where: { id },
    select: { id: true, userId: true, youtubeChannelId: true, status: true, progress: true, error: true, startedAt: true, completedAt: true },
  });

  // eslint-disable-next-line no-console
  console.log(job);
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});

