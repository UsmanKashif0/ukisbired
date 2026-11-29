/**
 * `npm run business:set-password` – reset a business owner's password
 * (e.g. they forgot it). Logs that login out on every device.
 *
 *   npm run business:set-password -- owner@ironfitness.pk
 *   npm run business:set-password -- owner@ironfitness.pk MyNewPassword123
 *
 * Without a password, a strong one is generated and shown once.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { randomBytes } from "node:crypto";
import { setAdminPassword } from "@/lib/auth/manage";
import { createDb } from "@/lib/db/client";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  const [email, given] = process.argv.slice(2);
  if (!email) throw new Error("Usage: npm run business:set-password -- owner@example.com [new-password]");
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const password = given || [...randomBytes(12)].map((b) => chars[b % chars.length]).join("");

  const { db, sql } = createDb(url);
  try {
    const admin = await setAdminPassword(db, email, password);
    console.log(`\n✅ New password for ${admin.email}: ${password}\n   (They've been logged out everywhere and must log in again.)\n`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(`\n❌ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
