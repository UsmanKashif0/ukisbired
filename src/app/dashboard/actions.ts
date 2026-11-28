"use server";
/**
 * SERVER ACTIONS for the staff dashboard.
 *
 * These functions run on the server, but buttons and forms in the browser can
 * call them directly. That also means ANYONE could call them, so every action:
 *   1. checks the login with requireAdmin()   (gives us the business id)
 *   2. validates its input with zod
 *   3. returns { ok: true, ... } or { ok: false, error: "friendly message" }
 */
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { endSession, requireAdmin } from "@/lib/auth/current";
import {
  bookClassSeat,
  cancelBooking,
  createBooking,
  getAvailableSlots,
  isBookingError,
  rescheduleBooking,
  updateBookingStatus,
} from "@/lib/booking";
import { cleanCustomerInput } from "@/lib/booking/customers";
import { getDb } from "@/lib/db/client";
import { customers } from "@/lib/db/schema";
import { findCustomerByPhone } from "@/lib/dashboard/queries";
import { formatLocalTime } from "@/lib/time";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

/** Runs an action with login check + friendly error handling. */
async function run<T>(fn: (ctx: Awaited<ReturnType<typeof requireAdmin>>) => Promise<T>): Promise<ActionResult<T>> {
  const ctx = await requireAdmin();
  try {
    return { ok: true, data: await fn(ctx) };
  } catch (err) {
    if (isBookingError(err)) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: "Some of the details are missing or invalid" };
    console.error("Dashboard action failed:", err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

/** After a change, re-render all dashboard pages with fresh data. */
const refreshDashboard = () => revalidatePath("/dashboard", "layout");

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const itemsSchema = z
  .array(z.object({ serviceId: uuid, resourceId: uuid.nullable().optional() }))
  .min(1)
  .max(5);

// ---------------------------------------------------------------------------

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

export async function setStatusAction(bookingId: string, status: string) {
  return run(async ({ business }) => {
    const parsed = z
      .object({ bookingId: uuid, status: z.enum(["booked", "confirmed", "arrived", "completed", "no_show"]) })
      .parse({ bookingId, status });
    await updateBookingStatus(getDb(), { businessId: business.id, ...parsed });
    refreshDashboard();
    return null;
  });
}

export async function cancelBookingAction(bookingId: string) {
  return run(async ({ business }) => {
    await cancelBooking(getDb(), { businessId: business.id, bookingId: uuid.parse(bookingId), by: "staff" });
    refreshDashboard();
    return null;
  });
}

export interface SlotOption {
  startsAt: string; // ISO string (UTC)
  label: string; // "3:30 PM"
  staff: string[]; // resource ids, one per service
}

/** Available start times for the booking form / reschedule picker. */
export async function getSlotsAction(input: {
  items: { serviceId: string; resourceId?: string | null }[];
  date: string;
  ignoreBookingId?: string;
}): Promise<ActionResult<SlotOption[]>> {
  return run(async ({ business }) => {
    const parsed = z
      .object({ items: itemsSchema, date: isoDate, ignoreBookingId: uuid.optional() })
      .parse(input);
    const slots = await getAvailableSlots(getDb(), { businessId: business.id, mode: "staff", ...parsed });
    return slots.map((s) => ({
      startsAt: s.startsAt.toISOString(),
      label: formatLocalTime(s.startsAt, business.timezone),
      staff: s.items.map((i) => i.resourceId),
    }));
  });
}

/** After the receptionist types a phone number: is this a known customer? */
export async function lookupCustomerAction(phone: string) {
  return run(async ({ business }) => findCustomerByPhone(getDb(), business.id, String(phone ?? "")));
}

export async function createBookingAction(input: {
  customer: { name: string; phone: string };
  items: { serviceId: string; resourceId?: string | null }[];
  startsAt: string;
  source: "phone" | "walk_in";
}): Promise<ActionResult<{ bookingId: string }>> {
  return run(async ({ business }) => {
    const parsed = z
      .object({
        customer: z.object({ name: z.string(), phone: z.string() }),
        items: itemsSchema,
        startsAt: z.string().datetime(),
        source: z.enum(["phone", "walk_in"]),
      })
      .parse(input);
    const { booking } = await createBooking(getDb(), {
      businessId: business.id,
      customer: parsed.customer,
      items: parsed.items,
      startsAt: new Date(parsed.startsAt),
      source: parsed.source,
    });
    refreshDashboard();
    return { bookingId: booking.id };
  });
}

export async function rescheduleAction(input: {
  bookingId: string;
  startsAt: string;
  items?: { serviceId: string; resourceId?: string | null }[];
}) {
  return run(async ({ business }) => {
    const parsed = z
      .object({ bookingId: uuid, startsAt: z.string().datetime(), items: itemsSchema.optional() })
      .parse(input);
    await rescheduleBooking(getDb(), {
      businessId: business.id,
      bookingId: parsed.bookingId,
      startsAt: new Date(parsed.startsAt),
      items: parsed.items,
      by: "staff",
    });
    refreshDashboard();
    return null;
  });
}

export async function bookClassSeatAction(input: { classSessionId: string; name: string; phone: string; source: "phone" | "walk_in" }) {
  return run(async ({ business }) => {
    const parsed = z
      .object({ classSessionId: uuid, name: z.string(), phone: z.string(), source: z.enum(["phone", "walk_in"]) })
      .parse(input);
    const result = await bookClassSeat(getDb(), {
      businessId: business.id,
      classSessionId: parsed.classSessionId,
      customer: { name: parsed.name, phone: parsed.phone },
      source: parsed.source,
    });
    refreshDashboard();
    return { seatsLeft: result.seatsLeft };
  });
}

export async function renameCustomerAction(customerId: string, name: string) {
  return run(async ({ business }) => {
    const id = uuid.parse(customerId);
    // Re-use the same name rules as bookings (phone is only used for validation here).
    const clean = cleanCustomerInput({ name, phone: "03000000000" }).name;
    await getDb()
      .update(customers)
      .set({ name: clean })
      .where(and(eq(customers.id, id), eq(customers.businessId, business.id)));
    refreshDashboard();
    return null;
  });
}
