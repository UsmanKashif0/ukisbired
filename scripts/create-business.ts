/**
 * `npm run business:create` – add a new client business.
 *
 * Asks a few questions (or take them as options), then creates the business
 * with its ONE login, default reminders (24 h + 2 h) and default messages.
 * The owner then adds staff, services and hours under Settings.
 *
 * Examples:
 *   npm run business:create
 *   npm run business:create -- --name "Glow Salon" --type salon --email owner@glowsalon.pk
 *
 * Options: --name --type (clinic|salon|gym) --slug --email --password --phone --address
 * If no --password is given, a strong one is generated and shown once.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { randomBytes } from "node:crypto";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { BUSINESS_TYPES, createBusinessWithDefaults, validateNewBusiness, type NewBusinessInput } from "@/lib/business/setup";
import { createDb } from "@/lib/db/client";

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [key, inline] = a.slice(2).split("=");
      out[key] = inline ?? argv[++i] ?? "";
    }
  }
  return out;
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "my-business";

/** 12 easy-to-type characters (no 0/O or 1/l confusion). */
function generatePassword() {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return [...randomBytes(12)].map((b) => chars[b % chars.length]).join("");
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  const args = parseArgs(process.argv.slice(2));
  // Read answers line by line (works when typed, and when answers are piped in).
  const rl = createInterface({ input: stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (question: string, fallback = "") => {
    stdout.write(fallback ? `${question} [${fallback}]: ` : `${question}: `);
    const { value, done } = await lines.next();
    const answer = done ? "" : String(value).trim();
    return answer || fallback;
  };

  try {
    // With options: use them (sensible defaults for anything optional). Without: ask.
    const interactive = Object.keys(args).length === 0;
    let name: string, type: string, slug: string, email: string, phone: string, address: string;
    if (interactive) {
      console.log("\nAdd a new business\n------------------");
      name = await ask("Business name (e.g. Glow Salon)");
      type = (await ask(`Type (${BUSINESS_TYPES.join(" / ")})`, "salon")).toLowerCase();
      for (let tries = 0; !(BUSINESS_TYPES as readonly string[]).includes(type) && tries < 3; tries++) {
        type = (await ask(`Please type one of: ${BUSINESS_TYPES.join(", ")}`)).toLowerCase();
      }
      slug = await ask("Booking link name", slugify(name));
      email = await ask("Owner's login email");
      phone = await ask("Business phone shown to customers (optional)");
      address = await ask("Address (optional)");
    } else {
      if (!args.name || !args.email || !args.type) throw new Error("With options, --name, --type and --email are required");
      name = args.name;
      type = args.type.toLowerCase();
      slug = args.slug || slugify(name);
      email = args.email;
      phone = args.phone ?? "";
      address = args.address ?? "";
    }
    const password = args.password || generatePassword();

    const input: NewBusinessInput = {
      name,
      type: type as NewBusinessInput["type"],
      slug,
      adminEmail: email,
      adminPassword: password,
      phone: phone || undefined,
      address: address || undefined,
    };

    const { db, sql } = createDb(url);
    try {
      await validateNewBusiness(db, input);
      const business = await createBusinessWithDefaults(db, input);
      const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
      console.log(`
✅ ${business.name} is ready!

  Booking link (for Instagram / WhatsApp):  ${appUrl}/book/${business.slug}
  Staff login:                              ${appUrl}/login
  Email:                                    ${email.trim().toLowerCase()}
  Password:                                 ${password}${args.password ? "" : "   ← write this down, it isn't shown again"}

Next steps for the owner (in the app, under ⚙ Settings):
  1. Staff & working hours – add each staff member and their weekly hours
  2. Services – add services, then tick them on each staff member
  3. Messages & reminders – check the message wording
  4. Share the booking link (Settings shows Copy / WhatsApp buttons)
`);
    } finally {
      await sql.end();
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(`\n❌ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
