"use server";
/**
 * PUBLIC server actions for the customer link page. Each one receives the
 * secret token and re-checks it on the server – the browser never says
 * which booking to change.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SlotOption } from "@/components/booking-picker";
import { isBookingError } from "@/lib/booking/errors";
import { getDb } from "@/lib/db/client";
import { cancelViaLink, confirmViaLink, rescheduleViaLink, slotsViaLink, stopMessagesViaLink } from "@/lib/public/customer-link";
import { clientIp } from "@/lib/security/request";
import { formatLocalTime } from "@/lib/time";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/);
const items = z
  .array(z.object({ serviceId: z.string().uuid(), resourceId: z.string().uuid().nullable().optional() }))
  .min(1)
  .max(5);

async function safely<T>(token: string, fn: (token: string, ip: string) => Promise<T>, changesData = true): Promise<Result<T>> {
  try {
    const parsed = tokenSchema.safeParse(token);
    if (!parsed.success) return { ok: false, error: "This link isn't valid." };
    const data = await fn(parsed.data, await clientIp());
    if (changesData) {
      revalidatePath(`/b/${parsed.data}`);
      revalidatePath("/dashboard", "layout"); // staff see the change straight away
    }
    return { ok: true, data };
  } catch (err) {
    if (isBookingError(err)) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: "Please check your choice and try again." };
    console.error("Customer link action failed:", err);
    return { ok: false, error: "Something went wrong. Please try again, or call the business." };
  }
}

export async function linkConfirmAction(token: string) {
  return safely(token, async (t, ip) => {
    await confirmViaLink(getDb(), t, ip);
    return null;
  });
}

export async function linkCancelAction(token: string) {
  return safely(token, async (t, ip) => {
    await cancelViaLink(getDb(), t, ip);
    return null;
  });
}

export async function linkStopMessagesAction(token: string) {
  return safely(token, async (t, ip) => {
    await stopMessagesViaLink(getDb(), t, ip);
    return null;
  });
}

export async function linkSlotsAction(
  token: string,
  input: { items: { serviceId: string; resourceId: string | null }[]; date: string },
): Promise<Result<SlotOption[]>> {
  return safely(token, async (t, ip) => {
    const parsed = z.object({ items, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input);
    const { slots, timezone } = await slotsViaLink(getDb(), t, ip, parsed);
    return slots.map((s) => ({
      startsAt: s.startsAt.toISOString(),
      label: formatLocalTime(s.startsAt, timezone),
      staff: s.items.map((i) => i.resourceId),
    }));
  }, false);
}

export async function linkRescheduleAction(
  token: string,
  input: { items: { serviceId: string; resourceId: string | null }[]; startsAt: string },
) {
  return safely(token, async (t, ip) => {
    const parsed = z.object({ items, startsAt: z.string().datetime() }).parse(input);
    await rescheduleViaLink(getDb(), t, ip, { items: parsed.items, startsAt: new Date(parsed.startsAt) });
    return null;
  });
}
