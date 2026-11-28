/**
 * Applies all migrations in /drizzle that haven't run yet.
 * Safe to run many times: already-applied migrations are skipped.
 */
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client";

export async function runMigrations(url: string) {
  const { db, sql } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
  } finally {
    await sql.end();
  }
}
