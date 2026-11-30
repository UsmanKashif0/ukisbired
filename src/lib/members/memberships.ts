/**
 * GYM MEMBERSHIPS: plans, adding members, renewing, cancelling, and working
 * out each member's status.
 *
 * Members are the `customers` table (the same people who book personal training),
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
import type { Db, DbOrTx, Tx } from "@/lib/db/client";
import { customers, membershipPlans, memberships, payments } from "@/lib/db/schema";
import { findOrCreateCustomer } from "@/lib/booking/customers";
import { SettingsError } from "@/lib/settings/errors";
import { addDays, localToday, type LocalDate } from "@/lib/time";
import {
  feeStatus,
  memberStatus,
  paidByMembership,
  periodEnd,
  type FeeStatus,
  type MemberState,
  type MemberStatus,
  type Membership,
} from "./status";

// The status maths lives in ./status (pure, no database); re-exported for convenience.
export * from "./status";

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
// Adding, renewing, cancelling
// ---------------------------------------------------------------------------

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

/**
 * Locks a member's row until the transaction ends, so two staff renewing or
 * taking a payment for the same member at the same moment queue up instead
 * of clashing. Throws if the member isn't this gym's (or was deleted).
 */
export async function lockMember(tx: Tx, businessId: string, customerId: string) {
  const [member] = await tx
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId)))
    .for("update");
  if (!member || member.deletedAt) throw new SettingsError("Member not found");
  return member;
}

/** The renewal itself. Call inside a transaction AFTER lockMember. */
export async function renewInTx(tx: Tx, input: RenewInput) {
  const today = localToday(input.timezone ?? "Asia/Karachi", input.now);
  const plan = await ownPlan(tx, input.businessId, input.planId);

  const existing = await tx
    .select()
    .from(memberships)
    .where(and(eq(memberships.customerId, input.customerId), eq(memberships.status, "active")))
    .orderBy(desc(memberships.endsOn))
    .limit(1);
  const latestEnd = existing[0]?.endsOn;

  let startsOn: LocalDate;
  if (latestEnd && latestEnd >= today) startsOn = addDays(latestEnd, 1); // still active: carry straight on
  else {
    startsOn = input.startOn && /^\d{4}-\d{2}-\d{2}$/.test(input.startOn) ? input.startOn : today;
    if (startsOn > today) throw new SettingsError("The start date can't be in the future");
    if (startsOn < addDays(today, -31)) throw new SettingsError("The start date can't be more than a month in the past");
  }

  const [row] = await tx
    .insert(memberships)
    .values({
      businessId: input.businessId,
      customerId: input.customerId,
      planId: plan.id,
      planName: plan.name,
      startsOn,
      endsOn: periodEnd(startsOn, plan.durationMonths),
      pricePkr: plan.pricePkr,
    })
    .returning();
  return row;
}

/** Adds the next membership period for a member (without a payment). Returns the new membership. */
export async function renewMembership(db: Db, input: RenewInput) {
  return db.transaction(async (tx) => {
    await lockMember(tx, input.businessId, input.customerId);
    return renewInTx(tx, input);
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
  fee: FeeStatus;
}

/** All of one member's memberships, newest first. */
export async function membershipsOf(db: DbOrTx, businessId: string, customerId: string) {
  return db
    .select()
    .from(memberships)
    .where(and(eq(memberships.businessId, businessId), eq(memberships.customerId, customerId)))
    .orderBy(desc(memberships.startsOn));
}

/** "overdue" = members whose fee is overdue (see feeStatus). */
export type MemberFilter = MemberState | "overdue" | "all";

/**
 * Members with their membership and fee status. `filter` narrows the list; `query` searches
 * by name or phone (any format, even partial). `limit` caps how many rows come
 * back for display – it's applied AFTER filtering, so "expired" really means
 * every expired member, however big the gym is.
 */
export async function listMembers(
  db: DbOrTx,
  business: { id: string; timezone: string },
  opts: { filter?: MemberFilter; query?: string; limit?: number; now?: Date } = {},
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

  // All the gym's memberships. Cancelled ones don't count for status, but money
  // paid towards them still counts as credit (see allocatePayments).
  const rows = await db.select().from(memberships).where(eq(memberships.businessId, business.id));
  // What's been paid towards each membership (for the paid / due / overdue status).
  const paidRows = await db
    .select({ membershipId: payments.membershipId, amountPkr: payments.amountPkr, voidedAt: payments.voidedAt })
    .from(payments)
    .where(and(eq(payments.businessId, business.id), isNull(payments.voidedAt)));
  const paid = paidByMembership(paidRows);

  const byMember = new Map<string, Membership[]>();
  for (const m of rows) {
    const list = byMember.get(m.customerId);
    if (list) list.push(m);
    else byMember.set(m.customerId, [m]);
  }

  const filter = opts.filter ?? "all";
  const result: MemberRow[] = [];
  for (const p of people) {
    const list = byMember.get(p.id) ?? [];
    const status = memberStatus(list, today);
    const fee = feeStatus(list, paid, today);
    if (filter === "overdue" ? fee.state !== "overdue" : filter !== "all" && status.state !== filter) continue;
    result.push({ ...p, status, fee });
    if (opts.limit && result.length >= opts.limit) break;
  }
  return result;
}

/** Counts for the dashboard: membership states, plus how many owe money and how much. */
export async function memberCounts(db: DbOrTx, business: { id: string; timezone: string }, now = new Date()) {
  const list = await listMembers(db, business, { now });
  const counts: Record<MemberState, number> & { overdue: number; overduePkr: number } = {
    active: 0,
    ending_soon: 0,
    expired: 0,
    none: 0,
    overdue: 0,
    overduePkr: 0,
  };
  for (const m of list) {
    counts[m.status.state]++;
    if (m.fee.state === "overdue") {
      counts.overdue++;
      counts.overduePkr += m.fee.totalPkr;
    }
  }
  return counts;
}
