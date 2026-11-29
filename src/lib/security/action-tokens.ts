/**
 * CUSTOMER ACTION LINKS: the secret code in links like https://…/b/<token>.
 *
 * - 32 random bytes (256 bits): impossible to guess.
 * - Only a SHA-256 hash is stored, so even someone reading the database
 *   can't rebuild a working link.
 * - Single-purpose: a token belongs to ONE booking and only allows actions on
 *   that booking (confirm / cancel / reschedule / stop messages).
 * - Expires when the appointment starts (expiry is updated if it's moved).
 *
 * The page that opens these links is built in Milestone 7.
 */
import { and, eq, gt, isNull } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { actionTokens, bookings } from "@/lib/db/schema";
import { randomToken, sha256 } from "./tokens";

export async function createActionToken(db: DbOrTx, booking: { id: string; businessId: string; startsAt: Date }) {
  const token = randomToken(32);
  await db.insert(actionTokens).values({
    businessId: booking.businessId,
    bookingId: booking.id,
    tokenHash: sha256(token),
    expiresAt: booking.startsAt,
  });
  return token;
}

/** The booking a link belongs to, or null if the link is unknown, revoked or expired. */
export async function findBookingByToken(db: DbOrTx, token: string | undefined, now = new Date()) {
  if (!token || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select({ booking: bookings, tokenId: actionTokens.id })
    .from(actionTokens)
    .innerJoin(bookings, eq(bookings.id, actionTokens.bookingId))
    .where(and(eq(actionTokens.tokenHash, sha256(token)), isNull(actionTokens.revokedAt), gt(actionTokens.expiresAt, now)));
  return row ?? null;
}

/** When a booking moves, its links stay valid until the NEW start time. */
export async function updateTokenExpiry(db: DbOrTx, bookingId: string, startsAt: Date) {
  await db.update(actionTokens).set({ expiresAt: startsAt }).where(and(eq(actionTokens.bookingId, bookingId), isNull(actionTokens.revokedAt)));
}

export function actionLink(appUrl: string, token: string) {
  return `${appUrl.replace(/\/$/, "")}/b/${token}`;
}
