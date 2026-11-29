"use server";
/**
 * PUBLIC server actions for the booking page. There is no login here, so
 * these never trust the browser: the business comes from the link (slug),
 * every input is validated, and spam protection runs on every booking.
 */
import { z } from "zod";
import type { SlotOption } from "@/components/booking-picker";
import { BookingError, isBookingError } from "@/lib/booking/errors";
import { getDb } from "@/lib/db/client";
import { findBusinessBySlug, getPublicSlots, createOnlineBooking } from "@/lib/public/booking";
import { clientIp } from "@/lib/security/request";
import { formatLocalDate, formatLocalTime } from "@/lib/time";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const items = z
  .array(z.object({ serviceId: z.string().uuid(), resourceId: z.string().uuid().nullable().optional() }))
  .min(1)
  .max(5);

async function safely<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (isBookingError(err)) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: "Please check your choices and try again." };
    console.error("Public booking error:", err);
    return { ok: false, error: "Something went wrong. Please try again, or call us." };
  }
}

async function businessFor(slug: string) {
  const business = await findBusinessBySlug(getDb(), String(slug));
  if (!business) throw new BookingError("NOT_FOUND", "This booking link isn't valid. Please check it with the business.");
  return business;
}

export async function publicSlotsAction(
  slug: string,
  input: { items: { serviceId: string; resourceId: string | null }[]; date: string },
): Promise<Result<SlotOption[]>> {
  return safely(async () => {
    const business = await businessFor(slug);
    const parsed = z.object({ items, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input);
    const slots = await getPublicSlots(getDb(), { businessId: business.id, ...parsed, ip: await clientIp() });
    return slots.map((s) => ({
      startsAt: s.startsAt.toISOString(),
      label: formatLocalTime(s.startsAt, business.timezone),
      staff: s.items.map((i) => i.resourceId),
    }));
  });
}

/** What the confirmation screen shows (the browser already knows the services and staff). */
export interface BookedSummary {
  date: string; // "Mon, 30 Nov"
  time: string; // "10:30 AM"
}

export async function publicBookAction(
  slug: string,
  input: {
    name: string;
    phone: string;
    items: { serviceId: string; resourceId: string | null }[];
    startsAt: string;
    honeypot?: string;
    formToken: string;
    turnstileToken?: string;
  },
): Promise<Result<BookedSummary>> {
  return safely(async () => {
    const business = await businessFor(slug);
    const parsed = z
      .object({
        name: z.string().max(200),
        phone: z.string().max(40),
        items,
        startsAt: z.string().datetime(),
        honeypot: z.string().max(500).optional(),
        formToken: z.string().max(200),
        turnstileToken: z.string().max(4000).optional(),
      })
      .parse(input);

    const { booking } = await createOnlineBooking(getDb(), {
      businessId: business.id,
      customer: { name: parsed.name, phone: parsed.phone },
      items: parsed.items,
      startsAt: new Date(parsed.startsAt),
      honeypot: parsed.honeypot,
      formToken: parsed.formToken,
      turnstileToken: parsed.turnstileToken,
      ip: await clientIp(),
    });
    return {
      date: formatLocalDate(booking.startsAt, business.timezone),
      time: formatLocalTime(booking.startsAt, business.timezone),
    };
  });
}
