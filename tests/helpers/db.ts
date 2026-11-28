/**
 * Test database helpers.
 *
 * - Refuses to run against your real database (TEST_DATABASE_URL must differ
 *   from DATABASE_URL), because tests empty every table.
 * - Runs migrations once, then `resetDb()` empties all tables between tests.
 */
import { sql } from "drizzle-orm";
import { createDb } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set – see .env.example");
if (process.env.DATABASE_URL === url && !process.env.CI) {
  throw new Error("TEST_DATABASE_URL must be a different database from DATABASE_URL");
}

export const testUrl: string = url;
export const { db: testDb, sql: testSql } = createDb(url);

let migrated: Promise<void> | null = null;
export function migrateTestDb() {
  migrated ??= runMigrations(testUrl);
  return migrated;
}

/** Empty every table. Deleting businesses cascades to everything they own. */
export async function resetDb() {
  await testDb.execute(sql`TRUNCATE TABLE businesses, rate_limits CASCADE`);
}
