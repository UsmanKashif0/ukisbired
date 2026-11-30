/**
 * MEMBER STATUS MATHS – pure functions (no database), so they're easy to test
 * and the same answer is used on every screen.
 *
 * Two separate questions:
 *   1. memberStatus: is the membership active, ending soon, expired, or none?
 *   2. feeStatus:    has the member paid, is money due, or is it overdue?
 *
 * Dates are LOCAL calendar dates ("2026-12-01", Pakistan time) and inclusive.
 */
import type { memberships, payments } from "@/lib/db/schema";
import { addDays, addMonths, daysBetween, type LocalDate } from "@/lib/time";

export type Membership = typeof memberships.$inferSelect;
export type Payment = typeof payments.$inferSelect;

/** A membership counts as "ending soon" in its last 3 days. */
export const ENDING_SOON_DAYS = 3;
/** Unpaid money becomes "overdue" 3 days after it's due. */
export const OVERDUE_AFTER_DAYS = 3;
/**
 * Someone who hasn't renewed counts as "overdue" only for 30 days after their
 * membership ended. After that they've probably left, so they stop filling up
 * the overdue list (they still show as Expired).
 */
export const OVERDUE_WINDOW_DAYS = 30;

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

/**
 * Last day (inclusive) of a membership starting on `startsOn` and lasting
 * `months`: the day before the same date N months later (1 Jan -> 31 Jan).
 * If that date doesn't exist (31 Jan + 1 month) it ends on the month's last
 * day (28/29 Feb), so back-to-back renewals never leave a gap.
 */
export function periodEnd(startsOn: LocalDate, months: number): LocalDate {
  const sameDate = addMonths(startsOn, months);
  const clamped = sameDate.slice(8) !== startsOn.slice(8); // e.g. 31 Jan -> 28 Feb
  return clamped ? sameDate : addDays(sameDate, -1);
}

// ---------------------------------------------------------------------------
// 1. Membership status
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
// 2. Fee status
// ---------------------------------------------------------------------------

export type FeeState = "paid" | "due" | "overdue";

export interface FeeStatus {
  state: FeeState;
  /** Still owed on memberships already given (e.g. renewed but paid only half). */
  balancePkr: number;
  /** The usual fee, if the member hasn't renewed since their membership ended (within 30 days). */
  renewalPkr: number;
  /** balancePkr + renewalPkr – what the receptionist should collect. */
  totalPkr: number;
  /** The date the money became due (for "overdue since …"). */
  dueSince: LocalDate | null;
}

/** How much has been paid towards each membership (voided payments don't count). */
export function paidByMembership(list: Pick<Payment, "membershipId" | "amountPkr" | "voidedAt">[]) {
  const paid = new Map<string, number>();
  for (const p of list) {
    if (!p.membershipId || p.voidedAt) continue;
    paid.set(p.membershipId, (paid.get(p.membershipId) ?? 0) + p.amountPkr);
  }
  return paid;
}

/**
 * Shares out everything a member has paid over their memberships, oldest
 * first. So one payment of Rs 10,000 settles two unpaid months of Rs 5,000,
 * and money paid for a period that was later cancelled still counts as credit.
 * `list` = ONE member's memberships (any status); `paid` from paidByMembership().
 */
export function allocatePayments(list: Membership[], paid: Map<string, number>) {
  let credit = list.reduce((sum, m) => sum + (paid.get(m.id) ?? 0), 0);
  const live = list.filter((m) => m.status === "active").sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  let balancePkr = 0;
  let firstUnpaid: Membership | null = null;
  for (const m of live) {
    const used = Math.min(credit, m.pricePkr);
    credit -= used;
    if (used < m.pricePkr) {
      balancePkr += m.pricePkr - used;
      firstUnpaid ??= m;
    }
  }
  return { balancePkr, firstUnpaid, creditPkr: credit };
}

/**
 * Money a member owes:
 *   - an unpaid (or part-paid) membership is DUE from its start date, and
 *     OVERDUE 3 days after that;
 *   - a member who hasn't renewed is DUE from the day their membership expires
 *     (the day after its last day), and OVERDUE 3 days after that – e.g. last
 *     day 28 Nov -> due 29 Nov -> overdue from 2 Dec (for up to 30 days).
 * `list` = ONE member's memberships; `paid` from paidByMembership().
 */
export function feeStatus(list: Membership[], paid: Map<string, number>, today: LocalDate): FeeStatus {
  const { balancePkr, firstUnpaid } = allocatePayments(list, paid);
  let dueSince: LocalDate | null = firstUnpaid?.startsOn ?? null;

  let renewalPkr = 0;
  const live = list.filter((m) => m.status === "active");
  const last = live.length ? live.reduce((a, b) => (b.endsOn > a.endsOn ? b : a)) : null;
  if (last && last.endsOn < today && daysBetween(last.endsOn, today) <= OVERDUE_WINDOW_DAYS) {
    renewalPkr = last.pricePkr;
    const renewalDue = addDays(last.endsOn, 1);
    if (!dueSince || renewalDue < dueSince) dueSince = renewalDue;
  }

  const totalPkr = balancePkr + renewalPkr;
  if (totalPkr <= 0 || !dueSince) return { state: "paid", balancePkr: 0, renewalPkr: 0, totalPkr: 0, dueSince: null };
  // The due date is day 0: due on the 1st -> overdue from the 4th.
  const overdue = daysBetween(dueSince, today) >= OVERDUE_AFTER_DAYS;
  return { state: overdue ? "overdue" : "due", balancePkr, renewalPkr, totalPkr, dueSince };
}
