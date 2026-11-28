/**
 * Smoke test: can we reach the TEST database?
 * If this fails, check TEST_DATABASE_URL in .env.local.
 */
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "@/lib/db/client";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set – see .env.example");

const { db, sql: conn } = createDb(url);
afterAll(() => conn.end());

describe("test database", () => {
  it("answers a simple query", async () => {
    const rows = await db.execute<{ answer: number }>(sql`select 1 + 1 as answer`);
    expect(Number(rows[0].answer)).toBe(2);
  });
});
