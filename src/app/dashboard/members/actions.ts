"use server";
/**
 * SERVER ACTIONS for members and payments. Same rules as every action:
 * login check, input validation, friendly errors.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/actions";
import { getDb } from "@/lib/db/client";
import { checkIn, undoCheckIn } from "@/lib/members/checkins";
import type { Warning } from "@/lib/members/checkins-shared";
import { addMember, setMemberDiscount } from "@/lib/members/memberships";
import { PAYMENT_METHODS, recordPayment, voidPayment } from "@/lib/members/payments";

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const refresh = () => revalidatePath("/dashboard", "layout");

export async function addMemberAction(input: { name: string; phone: string }) {
  return runAction(async ({ business }) => {
    const parsed = z.object({ name: z.string().max(100), phone: z.string().max(30) }).parse(input);
    const { member } = await addMember(getDb(), { businessId: business.id, ...parsed, timezone: business.timezone });
    refresh();
    return { id: member.id };
  });
}

const paymentSchema = z.object({
  amountPkr: z.coerce.number(),
  method: z.enum(PAYMENT_METHODS),
  paidOn: isoDate.optional(),
  note: z.string().max(500).optional(),
  renewPlanId: uuid.optional(),
  renewStartOn: isoDate.optional(),
  /** Left out = the member's saved discount; null = no discount this time. */
  discount: z.object({ kind: z.enum(["percent", "amount"]), value: z.coerce.number() }).nullable().optional(),
  partners: z.array(z.object({ name: z.string().max(100), phone: z.string().max(30) })).max(9).optional(),
});

export async function recordPaymentAction(customerId: string, input: z.input<typeof paymentSchema>) {
  return runAction(async ({ business }) => {
    const { payment, membership } = await recordPayment(getDb(), {
      businessId: business.id,
      customerId: uuid.parse(customerId),
      ...paymentSchema.parse(input),
      timezone: business.timezone,
    });
    refresh();
    return { paymentId: payment?.id ?? null, membershipId: membership?.id ?? null };
  });
}

export async function voidPaymentAction(paymentId: string) {
  return runAction(async ({ business }) => {
    await voidPayment(getDb(), business.id, uuid.parse(paymentId));
    refresh();
    return null;
  });
}

/** What the check-in screen shows after a tap (plain data, safe to send to the browser). */
export interface CheckInOutcome {
  checkInId: string;
  memberId: string;
  name: string;
  already: boolean;
  checkedInAt: string;
  warning: Warning;
  coveredUntil: string | null;
  daysLeft: number;
  feeTotalPkr: number;
  dueSince: string | null;
}

export async function checkInAction(customerId: string) {
  return runAction(async ({ business }): Promise<CheckInOutcome> => {
    const r = await checkIn(getDb(), business, uuid.parse(customerId));
    refresh();
    return {
      checkInId: r.checkIn.id,
      memberId: r.member.id,
      name: r.member.name,
      already: r.already,
      checkedInAt: r.checkIn.checkedInAt.toISOString(),
      warning: r.warning,
      coveredUntil: r.status.coveredUntil,
      daysLeft: r.status.daysLeft,
      feeTotalPkr: r.fee.totalPkr,
      dueSince: r.fee.dueSince,
    };
  });
}

export async function undoCheckInAction(checkInId: string) {
  return runAction(async ({ business }) => {
    await undoCheckIn(getDb(), business, uuid.parse(checkInId));
    refresh();
    return null;
  });
}

/** Saves (or removes, with null) a member's standing discount for future renewals. */
export async function setMemberDiscountAction(customerId: string, input: { kind: string; value: number; reason?: string } | null) {
  return runAction(async ({ business }) => {
    const parsed = z
      .object({ kind: z.enum(["percent", "amount"]), value: z.coerce.number(), reason: z.string().max(200).optional() })
      .nullable()
      .parse(input);
    await setMemberDiscount(getDb(), business.id, uuid.parse(customerId), parsed);
    refresh();
    return null;
  });
}
