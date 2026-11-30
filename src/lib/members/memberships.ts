/**
 * GYM MEMBERSHIPS: plans, adding members, renewing, cancelling, and working
 * out each member's status.
 *
 * Members are the `customers` table (same people who book classes and PT),
 * identified by phone number.
 *
 * Dates are LOCAL calendar dates ("2026-12-01", Pakistan time) and inclusive.
 *
 * Renewing:
 *   - still active (ends today or later)  -> the new period starts the day
 *     after the current one ends, so no paid days are lost;
 *   - expired or never had one            -> it starts today, or on an earlier
 *     date staff choose (up to 31 days back, for someone who paid late).
 *   A period ends the day before the same date N months later
 *   (1 Jan + 1 month -> ends 31 Jan). If that date doesn't exist (31 Jan + 1
 *   month), it ends on the last day of that month (28/29 Feb) – see periodEnd.
 */
import { and, asc, desc, eq, ilike, isNull, or } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { customers, membershipPlans, memberships } from "@/lib/db/schema";
import { findOrCreateCustomer } from "@/lib/booking/customers";
import { SettingsError } from "@/lib/settings/errors";
import { addDays, addMonths, daysBetween, localToday, type LocalDate } from "@/lib/time";

/** A membership counts as "ending soon" this many days before its last day. */
export const ENDING_SOON_DAYS = 3;

export type Membership = typeof memberships.$inferSelect;
export type Plan = typeof membershipPlans.$inferSelect;

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export interface PlanInput {
  name: string;
  durationMonths: number;
  pricePkr: number;
  active?: boolean;
}

function cleanPlan(input: PlanInput) {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) throw new SettingsError("Plan name must be 2–60 characters");
  const months = Number(input.durationMonths);
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new SettingsError("Length must be 1 to 24 months");
  const price = Number(input.pricePkr);
  if (!Number.isInteger(price) || price < 0 || price > 10_000_000) throw new SettingsError("Price must be a whole number of rupees");
  return { name, durationMonths: months, pricePkr: price, active: input.active ?? true };
}

export async function createPlan(db: DbOrTx, businessId: string, input: PlanInput) {
  const values = cleanPlan(input);
  const existing = await db.select({ sortOrder: membershipPlans.sortOrder }).from(membershipPlans).where(eq(membershipPlans.businessId, businessId));
  const sortOrder = existing.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1;
  const [row] = await db.insert(membershipPlans).values({ businessId, sortOrder, ...values }).returning();
  return row;
}

/** Editing a plan changes it for FUTURE renewals only (existing memberships keep their price). */
export async function updatePlan(db: DbOrTx, businessId: string, planId: string, input: PlanInput) {
  const values = cleanPlan(input);
  const [row] = await db
    .update(membershipPlans)
    .set(values)
    .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.businessId, businessId)))
    .returning();
  if (!row) throw new SettingsError("Plan not found");
  return row;
}

export async function listPlans(db: DbOrTx, businessId: string, opts: { activeOnly?: boolean } = {}) {
  const conditions = [eq(membershipPlans.businessId, businessId)];
  if (opts.activeOnly) conditions.push(eq(membershipPlans.active, true));
  return db.select().from(membershipPlans).where(and(...conditions)).orderBy(asc(membershipPlans.sortOrder), asc(membershipPlans.name));
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type MemberState = "active" | "ending_soon" | "expired" | "none";

export interface MemberStatus {
  state: MemberState;
  /** The membership covering today, or else the most recent one. */
  current: Membership | null;
  /** Last day of cover, counting renewals already paid for in advance. */
  coveredUntil: LocalDate | null;
  /** Days left including today (0 = expired). */
  daysLeft: number;
}

/** Works out a member's status from their memberships (pure – no database). */
export function memberStatus(list: Membership[], today: LocalDate): MemberStatus {
  const live = list.filter((m) => m.status === "active").sort((a, b) => a.endsOn.localeCompare(b.endsOn));
  if (live.length === 0) return { state: "none", current: null, coveredUntil: null, daysLeft: 0 };

  const covering = live.find((m) => m.startsOn <= today && m.endsOn >= today) ?? null;
  const coveredUntil = live[live.length - 1].endsOn;
  if (coveredUntil < today) {
    return { state: "expired", current: live[live.length - 1], coveredUntil, daysLeft: 0 };
  }
  // (A renewal paid in advance continues straight on from the current period,
  // so "covered until" is simply the last end date.)
  const daysLeft = daysBetween(today, coveredUntil) + 1;
  return {
    state: daysLeft <= ENDING_SOON_DAYS ? "ending_soon" : "active",
    current: covering ?? live.find((m) => m.endsOn >= today) ?? null,
    coveredUntil,
    daysLeft,
  };
}

// ---------------------------------------------------------------------------
// Adding, renewing, cancelling
// ---------------------------------------------------------------------------

/** Last day (inclusive) of a membership starting on `startsOn` and lasting `months`. */
export function periodEnd(startsOn: LocalDate, months: number): LocalDate {
  const sameDate = addMonths(startsOn, months);
  const clamped = sameDate.slice(8) !== startsOn.slice(8); // e.g. 31 Jan -> 28 Feb
  return clamped ? sameDate : addDays(sameDate, -1);
}

async function ownPlan(db: DbOrTx, businessId: string, planId: string) {
  const [plan] = await db
    .select()
    .from(membershipPlans)
    .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.businessId, businessId)));
  if (!plan) throw new SettingsError("Plan not found");
  if (!plan.active) throw new SettingsError(`The plan "${plan.name}" is switched off`);
  return plan;
}

export interface RenewInput {
  businessId: string;
  customerId: string;
  planId: string;
  /** Optional chosen start date (local). Ignored while the member is still active. */
  startOn?: LocalDate;
  timezone?: string;
  now?: Date;
}

/** Adds the next membership period for a member. Returns the new membership. */
export async function renewMembership(db: Db, input: RenewInput) {
  const today = localToday(input.timezone ?? "Asia/Karachi", input.now);
  return db.transaction(async (tx) => {
    // Lock the member so two renewals at the same moment can't overlap.
    const [member] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.businessId, input.businessId)))
      .for("update");
    if (!member || member.deletedAt) throw new SettingsError("Member not found");
    const plan = await ownPlan(tx, input.businessId, input.planId);

    const existing = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.customerId, member.id), eq(memberships.status, "active")))
      .orderBy(desc(memberships.endsOn))
      .limit(1);
    const latestEnd = existing[0]?.endsOn;

    const continuing = Boolean(latestEnd && latestEnd >= today);
    let startsOn: LocalDate;
    if (continuing) startsOn = addDays(latestEnd!, 1); // still active: carry straight on
    else {
      startsOn = input.startOn && /^\d{4}-\d{2}-\d{2}$/.test(input.startOn) ? input.startOn : today;
      if (startsOn > today) throw new SettingsError("The start date can't be in the future");
      if (startsOn < addDays(today, -31)) throw new SettingsError("The start date can't be more than a month in the past");
    }
    const endsOn = periodEnd(startsOn, plan.durationMonths);

    const [row] = await tx
      .insert(memberships)
      .values({
        businessId: input.businessId,
        customerId: member.id,
        planId: plan.id,
        planName: plan.name,
        startsOn,
        endsOn,
        pricePkr: plan.pricePkr,
      })
      .returning();
    return row;
  });
}

export interface NewMemberInput {
  businessId: string;
  name: string;
  phone: string;
  /** Optional: start a membership straight away. */
  planId?: string;
  startOn?: LocalDate;
  timezone?: string;
  now?: Date;
}

/** Adds a member (or finds them by phone) and optionally starts their first membership. */
export async function addMember(db: Db, input: NewMemberInput) {
  const member = await findOrCreateCustomer(db, input.businessId, { name: input.name, phone: input.phone }, { updateName: true });
  const membership = input.planId
    ? await renewMembership(db, {
        businessId: input.businessId,
        customerId: member.id,
        planId: input.planId,
        startOn: input.startOn,
        timezone: input.timezone,
        now: input.now,
      })
    : null;
  return { member, membership };
}

/** Cancels one membership period (e.g. entered by mistake). */
export async function cancelMembership(db: DbOrTx, businessId: string, membershipId: string, now = new Date()) {
  const [row] = await db
    .update(memberships)
    .set({ status: "cancelled", cancelledAt: now })
    .where(and(eq(memberships.id, membershipId), eq(memberships.businessId, businessId), eq(memberships.status, "active")))
    .returning();
  if (!row) throw new SettingsError("Membership not found or already cancelled");
  return row;
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export interface MemberRow {
  id: string;
  name: string;
  phone: string | null;
  status: MemberStatus;
}

/** All of one member's memberships, newest first. */
export async function membershipsOf(db: DbOrTx, businessId: string, customerId: string) {
  return db
    .select()
    .from(memberships)
    .where(and(eq(memberships.businessId, businessId), eq(memberships.customerId, customerId)))
    .orderBy(desc(memberships.startsOn));
}

/**
 * Members with their status. `filter` narrows to one state; `query` searches
 * by name or phone (any format, even partial). `limit` caps how many rows come
 * back for display – it's applied AFTER filtering, so "expired" really means
 * every expired member, however big the gym is.
 */
export async function listMembers(
  db: DbOrTx,
  business: { id: string; timezone: string },
  opts: { filter?: MemberState | "all"; query?: string; limit?: number; now?: Date } = {},
): Promise<MemberRow[]> {
  const today = localToday(business.timezone, opts.now);
  const conditions = [eq(customers.businessId, business.id), isNull(customers.deletedAt)];
  const q = (opts.query ?? "").trim().slice(0, 80);
  if (q) {
    const escaped = q.replace(/[%_\\]/g, (ch) => `\\${ch}`);
    const matchers = [ilike(customers.name, `%${escaped}%`)];
    // Phone numbers are stored as +923001234567, so drop a leading 0 / 92 / 0092
    // from what was typed. Only search by phone if 3+ digits are left, so "923"
    // doesn't match everyone with a 3 in their number.
    const digits = q.replace(/\D/g, "").replace(/^(0092|92|0)/, "");
    if (digits.length >= 3) matchers.push(ilike(customers.phone, `%${digits}%`));
    conditions.push(or(...matchers)!);
  }
  // Light columns only, so even a gym with thousands of members is quick.
  const people = await db
    .select({ id: customers.id, name: customers.name, phone: customers.phone })
    .from(customers)
    .where(and(...conditions))
    .orderBy(asc(customers.name));
  if (people.length === 0) return [];

  // All the gym's live memberships (cancelled ones don't affect status).
  const rows = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.businessId, business.id), eq(memberships.status, "active")));
  const byMember = new Map<string, Membership[]>();
  for (const m of rows) {
    const list = byMember.get(m.customerId);
    if (list) list.push(m);
    else byMember.set(m.customerId, [m]);
  }

  const filter = opts.filter ?? "all";
  const result: MemberRow[] = [];
  for (const p of people) {
    const status = memberStatus(byMember.get(p.id) ?? [], today);
    if (filter !== "all" && status.state !== filter) continue;
    result.push({ ...p, status });
    if (opts.limit && result.length >= opts.limit) break;
  }
  return result;
}

/** Counts for the dashboard: active, ending soon (≤3 days), expired, no membership. */
export async function memberCounts(db: DbOrTx, business: { id: string; timezone: string }, now = new Date()) {
  const list = await listMembers(db, business, { now });
  const counts: Record<MemberState, number> = { active: 0, ending_soon: 0, expired: 0, none: 0 };
  for (const m of list) counts[m.status.state]++;
  return counts;
}
