/**
 * The single shared database connection.
 *
 * - Uses the "postgres" (postgres.js) driver, which works well on serverless
 *   hosts like Vercel.
 * - `prepare: false` is required for Supabase's "transaction pooler".
 * - In development, Next.js reloads files often; we keep the connection on
 *   `globalThis` so we don't open a new one on every reload.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzle<typeof schema>>;
/** A database transaction (everything inside it is saved together, or not at all). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Functions that work both inside and outside a transaction accept this. */
export type DbOrTx = Db | Tx;

const globalForDb = globalThis as unknown as { sql?: postgres.Sql; db?: Db };

/** Creates a connection for a given URL (used by the app and by tests). */
export function createDb(url: string) {
  const sql = postgres(url, { prepare: false, max: 5 });
  return { sql, db: drizzle(sql, { schema }) };
}

/** The app's database. Connects lazily on first use. */
export function getDb(): Db {
  if (!globalForDb.db) {
    const { sql, db } = createDb(env().DATABASE_URL);
    globalForDb.sql = sql;
    globalForDb.db = db;
  }
  return globalForDb.db;
}
