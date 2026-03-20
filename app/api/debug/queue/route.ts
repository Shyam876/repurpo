import { NextResponse } from "next/server";
import { jobsQueue, redisHostForLog } from "@/lib/queue";

export const runtime = "nodejs";

/**
 * GET /api/debug/queue
 * Use this to verify the Next.js app has Redis configured the same as the worker.
 * Open in browser or: curl http://localhost:3000/api/debug/queue
 * Compare "redisHost" here with the worker terminal's "Redis: <host>".
 */
export async function GET() {
  const redisUrl = process.env.REDIS_URL;
  const host = redisHostForLog();

  // Force the queue to be created if not yet (so [queue] log appears in Next.js terminal)
  const queueConfigured = jobsQueue != null;
  let waitingCount: number | null = null;
  if (jobsQueue) {
    try {
      waitingCount = await jobsQueue.getWaitingCount();
    } catch (e) {
      waitingCount = -1;
    }
  }

  console.log(
    "[debug/queue] REDIS_URL present:",
    !!redisUrl,
    "| host:",
    host,
    "| queue configured:",
    queueConfigured,
    "| waiting jobs:",
    waitingCount ?? "—"
  );

  return NextResponse.json({
    redisUrlPresent: !!redisUrl,
    redisHost: host,
    queueConfigured,
    waitingJobCount: waitingCount,
    message:
      "Compare redisHost with the worker terminal. They must match exactly (e.g. both 'localhost'). If the worker shows a different host, fix REDIS_URL in .env and restart both processes.",
  });
}
