/**
 * Wipe ALL data from the Postgres database (all public tables) and, when configured,
 * flush the Redis logical database used by BullMQ (`REDIS_URL`).
 *
 * Usage:
 *   npm run db:wipe -- --dry-run              # show tables + Redis plan only
 *   npm run db:wipe -- --yes                  # actually truncate + FLUSHDB Redis
 *   WIPE_CONFIRM=yes npm run db:wipe -- --yes # alternative to --yes
 *
 * By default `_prisma_migrations` is kept so your schema + migration history stay intact.
 * Use `--include-migrations` to truncate that table too (you must run `npx prisma migrate deploy` after).
 *
 * Redis: `FLUSHDB` clears only the DB index in `REDIS_URL` (not other logical DBs on the server).
 * Use `--skip-redis` to truncate Postgres only.
 *
 * DANGER: Destroys all application data. Never run against production unless you mean it.
 */
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";

function parseArgs(argv: string[]) {
  return {
    dryRun: argv.includes("--dry-run"),
    yes: argv.includes("--yes") || process.env.WIPE_CONFIRM === "yes",
    includeMigrations: argv.includes("--include-migrations"),
    skipRedis: argv.includes("--skip-redis"),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

function redactRedisUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "(invalid REDIS_URL)";
  }
}

async function wipeRedis(options: { dryRun: boolean; skipRedis: boolean }): Promise<void> {
  if (options.skipRedis) {
    console.log("[db:wipe] Redis: skipped (--skip-redis).");
    return;
  }

  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    console.log("[db:wipe] Redis: REDIS_URL not set — skipping.");
    return;
  }

  const redis = new Redis(url, { maxRetriesPerRequest: null });

  try {
    const n = await redis.dbsize();
    const host = (() => {
      try {
        return new URL(url).host;
      } catch {
        return "?";
      }
    })();

    if (options.dryRun) {
      console.log(
        `[db:wipe] Redis dry-run: would FLUSHDB on ${host} (${redactRedisUrl(url)}) — ${n} key(s) in this logical DB`
      );
      return;
    }

    await redis.flushdb();
    console.log(`[db:wipe] Redis: FLUSHDB OK (${host}, was ${n} key(s)).`);
  } finally {
    await redis.quit();
  }
}

function quoteTable(schema: string, name: string): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return `${esc(schema)}.${esc(name)}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: npm run db:wipe -- [options]

Options:
  --dry-run              List tables + Redis plan; no changes
  --yes                  Required to perform truncate + Redis flush (or set WIPE_CONFIRM=yes)
  --include-migrations   Also empty _prisma_migrations (then run prisma migrate deploy)
  --skip-redis           Postgres only; do not FLUSHDB on REDIS_URL
  -h, --help             Show this help
`);
    process.exit(0);
  }

  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }

  const prisma = new PrismaClient({ log: ["error"] });

  const excludeMigrations = !args.includeMigrations;
  const rows = await prisma.$queryRawUnsafe<Array<{ tablename: string; schemaname: string }>>(`
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      ${excludeMigrations ? `AND tablename <> '_prisma_migrations'` : ""}
    ORDER BY tablename
  `);

  if (rows.length === 0) {
    console.log("[db:wipe] No tables found in public schema (nothing to do).");
    await prisma.$disconnect();
    return;
  }

  console.log(`[db:wipe] Found ${rows.length} table(s) in public schema:`);
  for (const r of rows) {
    console.log(`  - ${r.schemaname}.${r.tablename}`);
  }

  if (args.dryRun) {
    await wipeRedis({ dryRun: true, skipRedis: args.skipRedis });
    console.log("\n[db:wipe] Dry run — no changes made.");
    await prisma.$disconnect();
    return;
  }

  if (!args.yes) {
    console.error(
      "\n[db:wipe] Refusing to truncate without --yes or WIPE_CONFIRM=yes (safety)."
    );
    await prisma.$disconnect();
    process.exit(1);
  }

  const tableList = rows.map((r) => quoteTable(r.schemaname, r.tablename)).join(", ");
  const sql = `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`;

  console.log("\n[db:wipe] Executing TRUNCATE ... CASCADE");
  await prisma.$executeRawUnsafe(sql);
  console.log("[db:wipe] Done. All listed tables are empty.");

  if (args.includeMigrations) {
    console.warn(
      "[db:wipe] _prisma_migrations was truncated — run: npx prisma migrate deploy"
    );
  }

  await prisma.$disconnect();

  try {
    await wipeRedis({ dryRun: false, skipRedis: args.skipRedis });
  } catch (e) {
    console.error("[db:wipe] Redis flush failed (Postgres was already truncated):", e);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("[db:wipe] Failed:", e);
  process.exit(1);
});
