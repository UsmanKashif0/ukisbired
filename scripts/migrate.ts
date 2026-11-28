/** `npm run db:migrate` – bring the database (DATABASE_URL) up to date. */
import { config } from "dotenv";
config({ path: ".env.local" });

import { runMigrations } from "@/lib/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  process.exit(1);
}

runMigrations(url)
  .then(() => console.log("✅ Database is up to date"))
  .catch((err) => {
    console.error("❌ Migration failed:", err);
    process.exit(1);
  });
