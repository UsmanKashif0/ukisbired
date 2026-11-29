/**
 * GET /api/health – a tiny "is everything working?" check.
 * Returns { ok: true } when the app can talk to the database, plus yes/no
 * setup checks (are APP_SECRET / CRON_SECRET / APP_URL set?).
 * Handy after deploying: open https://your-app/api/health in a browser.
 */
import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";

export async function GET() {
  // Tell Next.js this must run on every request (never pre-built or cached).
  await connection();
  try {
    await getDb().execute(sql`select 1`);
    // Setup checks (yes/no only – never the secret values themselves).
    const checks = {
      appSecret: (process.env.APP_SECRET ?? "").length >= 16,
      cronSecret: (process.env.CRON_SECRET ?? "").length >= 16,
      appUrl: Boolean(process.env.APP_URL) && !/localhost/.test(process.env.APP_URL ?? ""),
      messageProvider: (process.env.MESSAGE_PROVIDER || "console").toLowerCase(),
    };
    return Response.json({ ok: true, database: "connected", checks });
  } catch (error) {
    console.error("Health check failed:", error);
    return Response.json({ ok: false, database: "unreachable" }, { status: 503 });
  }
}
