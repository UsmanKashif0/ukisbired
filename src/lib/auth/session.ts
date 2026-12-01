/**
 * Login sessions stored in the database (no Next.js code here, so it's easy to test).
 *
 * How login works:
 *   1. Email + password are checked (see login.ts).
 *   2. We create a random session token, store its SHA-256 hash in
 *      admin_sessions, and put the token itself in an httpOnly cookie.
 *   3. On every request we hash the cookie value and look it up.
 * Logging out deletes the row, so the cookie stops working immediately.
 * A login the owner has switched off stops working on the very next request.
 */
import { and, eq, gt } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { adminSessions, adminUsers, businesses } from "@/lib/db/schema";
import { randomToken, sha256 } from "@/lib/security/tokens";

export const SESSION_DAYS = 30;

export async function createSession(db: DbOrTx, adminUserId: string, now = new Date()) {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await db.insert(adminSessions).values({ adminUserId, tokenHash: sha256(token), expiresAt, createdAt: now });
  return { token, expiresAt };
}

export type Role = "owner" | "staff";

export interface SessionInfo {
  sessionId: string;
  admin: { id: string; email: string; name: string | null; role: Role };
  business: typeof businesses.$inferSelect;
}

/** Returns who is logged in for this cookie value, or null if invalid/expired. */
export async function findSession(db: DbOrTx, token: string | undefined, now = new Date()): Promise<SessionInfo | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db
    .select({
      sessionId: adminSessions.id,
      adminId: adminUsers.id,
      email: adminUsers.email,
      name: adminUsers.name,
      role: adminUsers.role,
      business: businesses,
    })
    .from(adminSessions)
    .innerJoin(adminUsers, eq(adminUsers.id, adminSessions.adminUserId))
    .innerJoin(businesses, eq(businesses.id, adminUsers.businessId))
    .where(and(eq(adminSessions.tokenHash, sha256(token)), gt(adminSessions.expiresAt, now), eq(adminUsers.active, true)));
  if (!row) return null;
  return {
    sessionId: row.sessionId,
    admin: { id: row.adminId, email: row.email, name: row.name, role: row.role },
    business: row.business,
  };
}

export async function deleteSession(db: DbOrTx, token: string | undefined) {
  if (!token) return;
  await db.delete(adminSessions).where(eq(adminSessions.tokenHash, sha256(token)));
}
