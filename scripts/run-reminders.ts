/**
 * `npm run reminders:run` – run the reminder job once from your computer
 * (handy for testing). On the live site a scheduler calls /api/cron/reminders.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { createDb } from "@/lib/db/client";
import { runReminderJob } from "@/lib/messaging/job";
import { getProvider } from "@/lib/messaging/providers";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  const { db, sql } = createDb(url);
  try {
    const result = await runReminderJob(db, { provider: getProvider(), appUrl: process.env.APP_URL || "http://localhost:3000" });
    console.log("Reminder job finished:", result);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("❌ Reminder job failed:", err);
  process.exit(1);
});
