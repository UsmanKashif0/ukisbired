/**
 * GET /api/health – a tiny "is everything working?" check.
 * Returns { ok: true } when the app can talk to the database.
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
    return Response.json({ ok: true, database: "connected" });
  } catch (error) {
    console.error("Health check failed:", error);
    return Response.json({ ok: false, database: "unreachable" }, { status: 503 });
  }
}
