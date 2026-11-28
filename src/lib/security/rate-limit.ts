/**
 * Simple rate limiting stored in Postgres ("fixed window" counting).
 *
 * Example: hitRateLimit(db, "login:email:a@b.com", 10, 900)
 *   = allow at most 10 attempts per 15 minutes for that email.
 *
 * Why the database and not memory? On Vercel each request may run on a
 * different server, so an in-memory counter would reset all the time.
 * One small upsert per request is cheap.
 */
import { lt, sql } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { rateLimits } from "@/lib/db/schema";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  /** Seconds until the current window ends (when blocked, try again after this). */
  retryAfterSeconds: number;
}

export async function hitRateLimit(
  db: DbOrTx,
  key: string,
  limit: number,
  windowSeconds: number,
  now: Date = new Date(),
): Promise<RateLimitResult> {
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);

  // Insert a counter for this window, or add 1 to the existing one, atomically.
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  // Now and then, delete old counters so the table stays small.
  if (Math.random() < 0.01) {
    await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(now.getTime() - 86_400_000)));
  }

  const retryAfterSeconds = Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000);
  return { allowed: row.count <= limit, count: row.count, retryAfterSeconds };
}
