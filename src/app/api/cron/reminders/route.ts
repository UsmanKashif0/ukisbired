/**
 * /api/cron/reminders – runs the reminder job once.
 *
 * Called every few minutes by a scheduler (Vercel Cron, cron-job.org, or
 * GitHub Actions – see the README). It's protected by CRON_SECRET: the
 * caller must send the header  "Authorization: Bearer <CRON_SECRET>".
 * (Vercel Cron sends exactly this header automatically when CRON_SECRET is set.)
 *
 * Safe to call as often as you like: the job never sends a message twice.
 */
import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { runReminderJob } from "@/lib/messaging/job";
import { getProvider } from "@/lib/messaging/providers";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false; // not configured = closed
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handle(request: Request) {
  await connection(); // never cache
  if (!authorized(request)) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runReminderJob(getDb(), { provider: getProvider(), appUrl: env().APP_URL });
    return Response.json({ ok: true, ...result });
  } catch (err) {
    console.error("Reminder job failed:", err);
    return Response.json({ ok: false, error: "Reminder job failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
