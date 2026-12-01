/**
 * Checking an email + password, with protection against password guessing:
 * at most 10 attempts per 15 minutes per email, and 30 per IP address.
 */
import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { adminUsers } from "@/lib/db/schema";
import { hitRateLimit } from "@/lib/security/rate-limit";
import { randomToken } from "@/lib/security/tokens";
import { hashPassword, verifyPassword } from "./password";
import { createSession } from "./session";

export type LoginResult = { ok: true; token: string; expiresAt: Date } | { ok: false; error: string };

// When the email doesn't exist we still check the password against a dummy
// hash, so "wrong email" and "wrong password" take the same time and
// attackers can't discover which emails have accounts.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword(randomToken()));

const WRONG = "Incorrect email or password";

export async function login(
  db: DbOrTx,
  input: { email: string; password: string; ip: string },
  now = new Date(),
): Promise<LoginResult> {
  const email = (input.email ?? "").trim().toLowerCase();
  const password = input.password ?? "";
  if (!email || !password) return { ok: false, error: "Please enter your email and password" };

  const byEmail = await hitRateLimit(db, `login:email:${email}`, 10, 15 * 60, now);
  const byIp = await hitRateLimit(db, `login:ip:${input.ip}`, 30, 15 * 60, now);
  if (!byEmail.allowed || !byIp.allowed) {
    const minutes = Math.ceil(Math.max(byEmail.retryAfterSeconds, byIp.retryAfterSeconds) / 60);
    return { ok: false, error: `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }

  const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.email, email));
  const valid = await verifyPassword(password, admin?.passwordHash ?? (await getDummyHash()));
  if (!admin || !valid) return { ok: false, error: WRONG };
  // Only said AFTER the password is right, so it reveals nothing to a guesser.
  if (!admin.active) return { ok: false, error: "This login has been switched off. Please ask the gym owner." };

  const session = await createSession(db, admin.id, now);
  await db.update(adminUsers).set({ lastLoginAt: now }).where(eq(adminUsers.id, admin.id));
  return { ok: true, ...session };
}
