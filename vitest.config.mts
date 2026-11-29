/**
 * Test settings.
 *
 * Two kinds of tests:
 *   tests/*.test.ts      – pure logic (phone numbers, time zones, slot maths). Always run.
 *   tests/*.db.test.ts   – need a real Postgres test database (TEST_DATABASE_URL).
 *
 * If TEST_DATABASE_URL isn't set (e.g. on your laptop before you've made a
 * second Supabase project), the database tests are skipped with a clear note
 * instead of failing. On GitHub (CI) the database is always required.
 */
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

config({ path: ".env.local", quiet: true });

const hasTestDb = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDb) {
  if (process.env.CI) {
    throw new Error("TEST_DATABASE_URL must be set in CI so the database tests run.");
  }
  console.warn(
    "\n⚠  TEST_DATABASE_URL is not set, so the database tests (*.db.test.ts) are SKIPPED.\n" +
      "   Only the pure logic tests will run. To run everything, create a SECOND free Supabase\n" +
      "   project (tests empty it!) and put its connection string in TEST_DATABASE_URL in .env.local.\n" +
      "   (GitHub runs all tests automatically after every push.)\n",
  );
}

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: hasTestDb ? [] : ["tests/**/*.db.test.ts"],
    // Database tests share one test database, so run files one after another.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000, // the first migration on a fresh remote database can take a while
  },
});
