/**
 * CHECK-INS: the receptionist finds the member (phone or name) and taps
 * "Check in".
 *
 * - Expired or overdue members are still let in, with a clear red warning,
 *   so staff can ask for the fee. (Turning people away is the owner's call.)
 * - One check-in per member per day: tapping twice doesn't count twice.
 * - A check-in tapped on the wrong person can be undone the same day.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { checkIns, customers, memberships, payments } from "@/lib/db/schema";
import { SettingsError } from "@/lib/settings/errors";
import { addDays, localToday, type LocalDate } from "@/lib/time";
import { listMembers, type MemberRow } from "./memberships";
import { feeStatus, memberStatus, paidByMembership, type FeeStatus, type MemberStatus } from "./status";

export type CheckIn = typeof checkIns.$inferSelect;

import { checkInWarning, type Warning } from "./checkins-shared";

export * from "./checkins-shared";

/** One member's membership + fee status right now. */
export async function memberSnapshot(db: DbOrTx, businessId: string, customerId: string, today: LocalDate) {
  const [list, paidRows] = await Promise.all([
    db.select().from(memberships).where(and(eq(memberships.businessId, businessId), eq(memberships.customerId, customerId))),
    db.select().from(payments).where(and(eq(payments.businessId, businessId), eq(payments.customerId, customerId))),
  ]);
  const status = memberStatus(list, today);
  const fee = feeStatus(list, paidByMembership(paidRows), today);
  return { status, fee, warning: checkInWarning(status, fee) };
}

export interface CheckInResult {
  checkIn: CheckIn;
  /** True if they were already checked in today (nothing new was saved). */
  already: boolean;
  member: { id: string; name: string };
  status: MemberStatus;
  fee: FeeStatus;
  warning: Warning;
}

/** Checks a member in for today (or tells you they already are). */
export async function checkIn(
  db: DbOrTx,
  business: { id: string; timezone: string },
  customerId: string,
  now = new Date(),
): Promise<CheckInResult> {
  const today = localToday(business.timezone, now);
  const [member] = await db
    .select({ id: customers.id, name: customers.name, deletedAt: customers.deletedAt })
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.businessId, business.id)));
  if (!member || member.deletedAt) throw new SettingsError("Member not found");

  const { status, fee, warning } = await memberSnapshot(db, business.id, member.id, today);
  // ON CONFLICT DO NOTHING: a second tap (or two staff at once) can't create a duplicate.
  const [created] = await db
    .insert(checkIns)
    .values({ businessId: business.id, customerId: member.id, checkinDate: today, checkedInAt: now, memberState: status.state, feeState: fee.state })
    .onConflictDoNothing({ target: [checkIns.customerId, checkIns.checkinDate] })
    .returning();
  const row =
    created ??
    (await db.select().from(checkIns).where(and(eq(checkIns.customerId, member.id), eq(checkIns.checkinDate, today))))[0];

  return { checkIn: row, already: !created, member: { id: member.id, name: member.name }, status, fee, warning };
}

/** Removes a check-in tapped by mistake. Only today's can be undone. */
export async function undoCheckIn(db: DbOrTx, business: { id: string; timezone: string }, checkInId: string, now = new Date()) {
  const [row] = await db
    .delete(checkIns)
    .where(and(eq(checkIns.id, checkInId), eq(checkIns.businessId, business.id), eq(checkIns.checkinDate, localToday(business.timezone, now))))
    .returning();
  if (!row) throw new SettingsError("Only today's check-ins can be undone");
  return row;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface SearchResult extends MemberRow {
  warning: Warning;
  /** Today's check-in, if they're already in. */
  checkedInToday: CheckIn | null;
}

/** Members matching a phone number or name, with today's check-in (max 20). */
export async function searchForCheckIn(
  db: DbOrTx,
  business: { id: string; timezone: string },
  query: string,
  now = new Date(),
): Promise<SearchResult[]> {
  if (query.trim().length < 2) return [];
  const rows = await listMembers(db, business, { query, limit: 20, now });
  if (rows.length === 0) return [];
  const today = localToday(business.timezone, now);
  const todays = await db
    .select()
    .from(checkIns)
    .where(and(eq(checkIns.businessId, business.id), eq(checkIns.checkinDate, today)));
  const byMember = new Map(todays.map((c) => [c.customerId, c]));
  return rows.map((r) => ({ ...r, warning: checkInWarning(r.status, r.fee), checkedInToday: byMember.get(r.id) ?? null }));
}

/** Today's check-ins, newest first, with names and the warning they had at the time. */
export async function todaysCheckIns(db: DbOrTx, business: { id: string; timezone: string }, now = new Date()) {
  return db
    .select({ checkIn: checkIns, name: customers.name, phone: customers.phone })
    .from(checkIns)
    .innerJoin(customers, eq(customers.id, checkIns.customerId))
    .where(and(eq(checkIns.businessId, business.id), eq(checkIns.checkinDate, localToday(business.timezone, now))))
    .orderBy(desc(checkIns.checkedInAt));
}

/** A member's recent check-ins plus how many in the last 30 days. */
export async function checkInHistory(
  db: DbOrTx,
  business: { id: string; timezone: string },
  customerId: string,
  now = new Date(),
) {
  const since = addDays(localToday(business.timezone, now), -29);
  const [recent, [counts]] = await Promise.all([
    db
      .select()
      .from(checkIns)
      .where(and(eq(checkIns.businessId, business.id), eq(checkIns.customerId, customerId)))
      .orderBy(desc(checkIns.checkinDate))
      .limit(10),
    db
      .select({
        last30: sql<number>`COUNT(*) FILTER (WHERE ${checkIns.checkinDate} >= ${since})::int`,
        total: sql<number>`COUNT(*)::int`,
      })
      .from(checkIns)
      .where(and(eq(checkIns.businessId, business.id), eq(checkIns.customerId, customerId))),
  ]);
  return { recent, last30: counts.last30, total: counts.total };
}
