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
 *
 * Price at sale (see ./pricing): plan price − discount + the gym's tax. The
 * member's saved discount is used unless staff change it on the payment form.
 *
 * Plans for several people (e.g. a couple plan): the payer and each partner
 * get their own membership with a shared group_id. The payer's row holds the
 * whole price; partners' rows are Rs 0 so money is never counted twice.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db, DbOrTx, Tx } from "@/lib/db/client";
import { businesses, customers, membershipPlans, memberships, payments } from "@/lib/db/schema";
import { findOrCreateCustomer } from "@/lib/booking/customers";
import { SettingsError } from "@/lib/settings/errors";
import { dayLabel } from "@/lib/format";
import { addDays, localToday, type LocalDate } from "@/lib/time";
import { cleanDiscount, discountNote, parseTaxPercent, priceFor, type Discount } from "./pricing";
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
  /** How many people one sale covers (1 = normal, 2 = couple plan). */
  people?: number;
  active?: boolean;
}

function cleanPlan(input: PlanInput) {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) throw new SettingsError("Plan name must be 2–60 characters");
  const months = Number(input.durationMonths);
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new SettingsError("Length must be 1 to 24 months");
  const price = Number(input.pricePkr);
  if (!Number.isInteger(price) || price < 0 || price > 10_000_000) throw new SettingsError("Price must be a whole number of rupees");
  const people = Number(input.people ?? 1);
  if (!Number.isInteger(people) || people < 1 || people > 10) throw new SettingsError("A plan can cover 1 to 10 people");
  return { name, durationMonths: months, pricePkr: price, people, active: input.active ?? true };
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

/**
 * The gym's tax rate for memberships, typed as a percentage ("16", "17.5", "0").
 * Applies to future sales only: each membership keeps the rate it was sold with.
 */
export async function setTaxRate(db: DbOrTx, businessId: string, percent: string | number) {
  const taxRateBp = parseTaxPercent(percent);
  await db.update(businesses).set({ taxRateBp }).where(eq(businesses.id, businessId));
  return taxRateBp;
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
  /** The member who pays (on a multi-person plan, the others are `partnerIds`). */
  customerId: string;
  planId: string;
  /** Optional chosen start date (local). Ignored for anyone who is still active. */
  startOn?: LocalDate;
  /**
   * Discount for this sale. Leave out to use the member's saved discount;
   * null = no discount this time.
   */
  discount?: Discount | null;
  /** The other people on a multi-person plan (exactly people − 1 of them). */
  partnerIds?: string[];
  timezone?: string;
  now?: Date;
}

/**
 * Locks members' rows until the transaction ends, so two staff renewing or
 * taking a payment for the same person at the same moment queue up instead
 * of clashing. Locks in a fixed order (by id) so two transactions can never
 * wait on each other forever. Throws if a member isn't this gym's (or was deleted).
 */
export async function lockMembers(tx: Tx, businessId: string, customerIds: string[]) {
  const ids = [...new Set(customerIds)].sort();
  const rows = await tx
    .select()
    .from(customers)
    .where(and(inArray(customers.id, ids), eq(customers.businessId, businessId)))
    .orderBy(asc(customers.id))
    .for("update");
  if (rows.length !== ids.length || rows.some((r) => r.deletedAt)) throw new SettingsError("Member not found");
  return rows;
}

export async function lockMember(tx: Tx, businessId: string, customerId: string) {
  const [member] = await lockMembers(tx, businessId, [customerId]);
  return member;
}

/**
 * Where one person's next period starts:
 *   - still active -> the day after their current period ends (carry straight on);
 *   - otherwise    -> today, or the chosen earlier date (up to 31 days back),
 *     but never on or before the last day they already had – nobody pays
 *     twice for the same day. For the payer that's refused with a clear
 *     message; a partner on a shared plan simply starts the day after.
 */
async function nextStart(
  tx: Tx,
  customerId: string,
  today: LocalDate,
  startOn: LocalDate | undefined,
  onOverlap: "refuse" | "move",
): Promise<LocalDate> {
  const [latest] = await tx
    .select({ endsOn: memberships.endsOn })
    .from(memberships)
    .where(and(eq(memberships.customerId, customerId), eq(memberships.status, "active")))
    .orderBy(desc(memberships.endsOn))
    .limit(1);
  if (latest && latest.endsOn >= today) return addDays(latest.endsOn, 1); // still active: carry straight on
  let start = startOn && /^\d{4}-\d{2}-\d{2}$/.test(startOn) ? startOn : today;
  if (start > today) throw new SettingsError("The start date can't be in the future");
  if (start < addDays(today, -31)) throw new SettingsError("The start date can't be more than a month in the past");
  if (latest && start <= latest.endsOn) {
    if (onOverlap === "move") start = addDays(latest.endsOn, 1);
    else throw new SettingsError(`Their last membership ran until ${dayLabel(latest.endsOn)}, so the new one must start after that`);
  }
  return start;
}

/**
 * The renewal itself. Call inside a transaction AFTER locking the payer and
 * any partners (lockMembers). Returns the payer's membership and the partners'.
 */
export async function renewInTx(tx: Tx, input: RenewInput) {
  const today = localToday(input.timezone ?? "Asia/Karachi", input.now);
  const plan = await ownPlan(tx, input.businessId, input.planId);

  // Partners: exactly the right number, all different people.
  const partnerIds = input.partnerIds ?? [];
  const needed = plan.people - 1;
  if (partnerIds.length !== needed) {
    throw new SettingsError(
      needed === 0
        ? `"${plan.name}" is for one person`
        : `"${plan.name}" covers ${plan.people} people – add ${needed === 1 ? "the other person" : `the other ${needed}`}`,
    );
  }
  if (new Set([input.customerId, ...partnerIds]).size !== plan.people) throw new SettingsError("Each person on the plan must be different");

  // Price: plan price − discount (saved on the payer, unless changed) + the gym's tax.
  const [[business], [payer]] = await Promise.all([
    tx.select({ taxRateBp: businesses.taxRateBp }).from(businesses).where(eq(businesses.id, input.businessId)),
    tx.select().from(customers).where(eq(customers.id, input.customerId)),
  ]);
  let discount: Discount | null = null;
  let reason: string | null = null;
  if (input.discount === undefined) {
    if (payer.discountKind && payer.discountValue) {
      discount = { kind: payer.discountKind as Discount["kind"], value: payer.discountValue };
      reason = payer.discountReason;
    }
  } else if (input.discount !== null) {
    discount = cleanDiscount(input.discount);
  }
  const price = priceFor(plan.pricePkr, discount, business.taxRateBp);
  const groupId = plan.people > 1 ? randomUUID() : null;

  const base = { businessId: input.businessId, planId: plan.id, planName: plan.name, groupId };
  const payerStart = await nextStart(tx, input.customerId, today, input.startOn, "refuse");
  const [membership] = await tx
    .insert(memberships)
    .values({
      ...base,
      customerId: input.customerId,
      startsOn: payerStart,
      endsOn: periodEnd(payerStart, plan.durationMonths),
      listPricePkr: price.listPricePkr,
      discountPkr: price.discountPkr,
      discountNote: discount && price.discountPkr > 0 ? discountNote(discount, reason) : null,
      taxRateBp: price.taxRateBp,
      taxPkr: price.taxPkr,
      pricePkr: price.totalPkr,
    })
    .returning();

  const partners: Membership[] = [];
  for (const partnerId of partnerIds) {
    const start = await nextStart(tx, partnerId, today, input.startOn, "move");
    const [row] = await tx
      .insert(memberships)
      .values({ ...base, customerId: partnerId, startsOn: start, endsOn: periodEnd(start, plan.durationMonths), listPricePkr: 0, pricePkr: 0 })
      .returning();
    partners.push(row);
  }
  return { membership, partners };
}

/** Adds the next membership period (without a payment). Returns the payer's new membership. */
export async function renewMembership(db: Db, input: RenewInput) {
  return db.transaction(async (tx) => {
    await lockMembers(tx, input.businessId, [input.customerId, ...(input.partnerIds ?? [])]);
    return (await renewInTx(tx, input)).membership;
  });
}

/** The people who shared a multi-person membership with this one (names), and who paid. */
export async function groupMembers(db: DbOrTx, businessId: string, groupIds: string[]) {
  if (groupIds.length === 0) return [];
  return db
    .select({ groupId: memberships.groupId, customerId: customers.id, name: customers.name, pays: sql<boolean>`${memberships.pricePkr} <> 0` })
    .from(memberships)
    .innerJoin(customers, eq(customers.id, memberships.customerId))
    .where(and(eq(memberships.businessId, businessId), inArray(memberships.groupId, groupIds)));
}

// ---------------------------------------------------------------------------
// Saved discounts
// ---------------------------------------------------------------------------

/**
 * Saves (or removes, with null) a member's standing discount. It applies to
 * their FUTURE renewals; memberships already sold keep their price.
 */
export async function setMemberDiscount(
  db: DbOrTx,
  businessId: string,
  customerId: string,
  input: { kind: string; value: unknown; reason?: string } | null,
) {
  let values: { discountKind: string | null; discountValue: number | null; discountReason: string | null };
  if (input === null) values = { discountKind: null, discountValue: null, discountReason: null };
  else {
    const d = cleanDiscount(input);
    const reason = (input.reason ?? "").trim().replace(/\s+/g, " ");
    if (reason.length > 80) throw new SettingsError("The reason is too long (max 80 characters)");
    values = { discountKind: d.kind, discountValue: d.value, discountReason: reason || null };
  }
  const [row] = await db
    .update(customers)
    .set(values)
    .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId), isNull(customers.deletedAt)))
    .returning();
  if (!row) throw new SettingsError("Member not found");
  return row;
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

/**
 * Cancels a membership period entered by mistake. On a shared (couple/group)
 * plan the whole sale is cancelled – everyone on it – so nobody is left with
 * a free membership. Money already paid stays on record as credit.
 */
export async function cancelMembership(db: DbOrTx, businessId: string, membershipId: string, now = new Date()) {
  const [row] = await db
    .update(memberships)
    .set({ status: "cancelled", cancelledAt: now })
    .where(and(eq(memberships.id, membershipId), eq(memberships.businessId, businessId), eq(memberships.status, "active")))
    .returning();
  if (!row) throw new SettingsError("Membership not found or already cancelled");
  if (row.groupId) {
    await db
      .update(memberships)
      .set({ status: "cancelled", cancelledAt: now })
      .where(and(eq(memberships.groupId, row.groupId), eq(memberships.businessId, businessId), eq(memberships.status, "active")));
  }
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
