/**
 * PAYMENTS: staff write down money a member paid (cash, bank transfer,
 * JazzCash, Easypaisa or other). There is no online payment.
 *
 * One form does both jobs, like the receptionist does at the desk:
 *   - "Renew + pay": choose a plan -> a new membership period is added AND the
 *     payment is linked to it (amount 0 = renew now, pay later).
 *   - "Pay only":    no plan -> the payment goes towards the oldest unpaid
 *     membership, or is a general payment if nothing is owed.
 *
 * Every payment gets the gym's next receipt number (1, 2, 3…). Mistakes are
 * voided, never deleted.
 */
import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx, Tx } from "@/lib/db/client";
import { businesses, customers, memberships, paymentMethod, payments } from "@/lib/db/schema";
import { SettingsError } from "@/lib/settings/errors";
import { addDays, localToday, type LocalDate } from "@/lib/time";
import { findOrCreateCustomer } from "@/lib/booking/customers";
import { groupMembers, lockMembers, renewInTx } from "./memberships";
import type { Discount } from "./pricing";
import { allocatePayments, feeStatus, paidByMembership, type Membership, type Payment } from "./status";

export type PaymentMethod = (typeof paymentMethod.enumValues)[number];
export const PAYMENT_METHODS = paymentMethod.enumValues;

/** Names shown to staff and on receipts. */
export const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  bank: "Bank transfer",
  jazzcash: "JazzCash",
  easypaisa: "Easypaisa",
  other: "Other",
};

/** How far back a payment date may go (e.g. writing up last week's cash book). */
export const MAX_BACKDATE_DAYS = 31;
export const MAX_NOTE_LENGTH = 200;

export interface RecordPaymentInput {
  businessId: string;
  customerId: string;
  /** Whole rupees. 0 is allowed only together with a renewal ("pay later"). */
  amountPkr: number;
  method: PaymentMethod;
  /** Local date the money was received. Defaults to today. */
  paidOn?: LocalDate;
  note?: string;
  /** Renew with this plan in the same step. */
  renewPlanId?: string;
  /** Start date for the renewal if the member has expired (see renewInTx). */
  renewStartOn?: LocalDate;
  /** Discount for the renewal. Leave out = the member's saved discount; null = none. */
  discount?: Discount | null;
  /** The other people on a multi-person plan, by name + phone (found or added). */
  partners?: { name: string; phone: string }[];
  timezone?: string;
  now?: Date;
}

function cleanPayment(input: RecordPaymentInput, today: LocalDate) {
  const amount = Number(input.amountPkr);
  if (!Number.isInteger(amount) || amount < 0 || amount > 10_000_000) throw new SettingsError("Amount must be a whole number of rupees");
  if (amount === 0 && !input.renewPlanId) throw new SettingsError("Please enter the amount paid");
  if (!PAYMENT_METHODS.includes(input.method)) throw new SettingsError("Please choose how they paid");
  const paidOn = input.paidOn || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new SettingsError("Please choose a valid date");
  if (paidOn > today) throw new SettingsError("The payment date can't be in the future");
  if (paidOn < addDays(today, -MAX_BACKDATE_DAYS)) throw new SettingsError("The payment date can't be more than a month ago");
  const note = (input.note ?? "").trim().replace(/\s+/g, " ");
  if (note.length > MAX_NOTE_LENGTH) throw new SettingsError(`The note is too long (max ${MAX_NOTE_LENGTH} characters)`);
  return { amount, paidOn, note: note || null };
}

/** The gym's next receipt number. Two payments at once can't get the same one. */
async function nextReceiptNo(tx: Tx, businessId: string) {
  // A lock just for "receipt numbers of this gym", released when the transaction ends.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`receipt:${businessId}`}))`);
  const [row] = await tx
    .select({ max: sql<number>`COALESCE(MAX(${payments.receiptNo}), 0)::int` })
    .from(payments)
    .where(eq(payments.businessId, businessId));
  return row.max + 1;
}

/** The member's oldest membership not yet covered by what they've paid, if any. */
async function oldestUnpaid(tx: Tx, businessId: string, customerId: string) {
  const [list, paidRows] = await Promise.all([
    tx.select().from(memberships).where(and(eq(memberships.businessId, businessId), eq(memberships.customerId, customerId))),
    tx.select().from(payments).where(and(eq(payments.businessId, businessId), eq(payments.customerId, customerId))),
  ]);
  return allocatePayments(list, paidByMembership(paidRows)).firstUnpaid;
}

/**
 * Records a payment (and optionally renews). Returns the payment (null for
 * "renew now, pay later") and the new membership (null if not renewing).
 */
export async function recordPayment(db: Db, input: RecordPaymentInput) {
  const today = localToday(input.timezone ?? "Asia/Karachi", input.now);
  const { amount, paidOn, note } = cleanPayment(input, today);

  return db.transaction(async (tx) => {
    // Partners on a couple/group plan are found by phone, or added as new members.
    const partnerIds: string[] = [];
    for (const p of input.renewPlanId ? (input.partners ?? []) : []) {
      partnerIds.push((await findOrCreateCustomer(tx, input.businessId, p, { updateName: true })).id);
    }
    await lockMembers(tx, input.businessId, [input.customerId, ...partnerIds]);

    let membership: Membership | null = null;
    let partners: Membership[] = [];
    if (input.renewPlanId) {
      ({ membership, partners } = await renewInTx(tx, {
        businessId: input.businessId,
        customerId: input.customerId,
        planId: input.renewPlanId,
        startOn: input.renewStartOn,
        discount: input.discount,
        partnerIds,
        timezone: input.timezone,
        now: input.now,
      }));
    }
    if (amount === 0) return { payment: null, membership, partners };

    const linkTo = membership ?? (await oldestUnpaid(tx, input.businessId, input.customerId));
    const [payment] = await tx
      .insert(payments)
      .values({
        businessId: input.businessId,
        customerId: input.customerId,
        membershipId: linkTo?.id ?? null,
        receiptNo: await nextReceiptNo(tx, input.businessId),
        amountPkr: amount,
        method: input.method,
        paidOn,
        note,
      })
      .returning();
    return { payment, membership, partners };
  });
}

/** Voids a payment entered by mistake. It stays on record (marked VOID) but no longer counts. */
export async function voidPayment(db: DbOrTx, businessId: string, paymentId: string, now = new Date()) {
  const [row] = await db
    .update(payments)
    .set({ voidedAt: now })
    .where(and(eq(payments.id, paymentId), eq(payments.businessId, businessId), sql`${payments.voidedAt} IS NULL`))
    .returning();
  if (!row) throw new SettingsError("Payment not found or already voided");
  return row;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** A member's payments, newest first, with the period each one paid for. */
export async function paymentsOf(db: DbOrTx, businessId: string, customerId: string) {
  return db
    .select({
      payment: payments,
      planName: memberships.planName,
      startsOn: memberships.startsOn,
      endsOn: memberships.endsOn,
    })
    .from(payments)
    .leftJoin(memberships, eq(memberships.id, payments.membershipId))
    .where(and(eq(payments.businessId, businessId), eq(payments.customerId, customerId)))
    .orderBy(desc(payments.paidOn), desc(payments.receiptNo));
}

/** Paid / due / overdue for one member. */
export async function memberFees(db: DbOrTx, business: { id: string; timezone: string }, customerId: string, now = new Date()) {
  const [list, paidRows] = await Promise.all([
    db.select().from(memberships).where(and(eq(memberships.businessId, business.id), eq(memberships.customerId, customerId))),
    db.select().from(payments).where(and(eq(payments.businessId, business.id), eq(payments.customerId, customerId))),
  ]);
  return feeStatus(list, paidByMembership(paidRows), localToday(business.timezone, now));
}

export interface Receipt {
  payment: Payment;
  business: { name: string; phone: string | null; address: string | null };
  member: { id: string; name: string; phone: string | null };
  membership: Membership | null;
  /** On a multi-person plan: everyone it covers (payer first). */
  coversNames: string[];
  /** What the member still owed right after this payment (0 = all paid up). */
  balanceAfterPkr: number;
}

/** Everything shown on a receipt. Null if it isn't this gym's payment. */
export async function getReceipt(db: DbOrTx, businessId: string, paymentId: string): Promise<Receipt | null> {
  const [row] = await db
    .select({ payment: payments, member: customers, business: businesses, membership: memberships })
    .from(payments)
    .innerJoin(customers, eq(customers.id, payments.customerId))
    .innerJoin(businesses, eq(businesses.id, payments.businessId))
    .leftJoin(memberships, eq(memberships.id, payments.membershipId))
    .where(and(eq(payments.id, paymentId), eq(payments.businessId, businessId)));
  if (!row) return null;

  // The balance AT THE TIME of this payment, so an old receipt never changes:
  // only memberships that existed then, and payments up to this receipt number.
  const [list, earlier] = await Promise.all([
    db
      .select()
      .from(memberships)
      // Compared inside the database: it keeps microseconds, JavaScript dates don't.
      .where(
        and(
          eq(memberships.customerId, row.member.id),
          sql`${memberships.createdAt} <= (SELECT p.created_at FROM payments p WHERE p.id = ${row.payment.id})`,
        ),
      ),
    db
      .select()
      .from(payments)
      .where(and(eq(payments.customerId, row.member.id), lte(payments.receiptNo, row.payment.receiptNo))),
  ]);
  const { balancePkr } = allocatePayments(list, paidByMembership(earlier));
  return {
    payment: row.payment,
    business: { name: row.business.name, phone: row.business.phone, address: row.business.address },
    member: { id: row.member.id, name: row.member.name, phone: row.member.phone },
    membership: row.membership,
    coversNames: row.membership?.groupId
      ? (await groupMembers(db, businessId, [row.membership.groupId]))
          .sort((a, b) => Number(b.pays) - Number(a.pays))
          .map((g) => g.name)
      : [],
    balanceAfterPkr: balancePkr,
  };
}
