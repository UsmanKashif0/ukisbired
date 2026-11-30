"use server";
/**
 * SERVER ACTIONS for members and payments. Same rules as every action:
 * login check, input validation, friendly errors.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/actions";
import { getDb } from "@/lib/db/client";
import { addMember } from "@/lib/members/memberships";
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
