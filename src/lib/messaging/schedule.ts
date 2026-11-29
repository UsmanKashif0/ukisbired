/**
 * PLANNING MESSAGES for a booking (called whenever a booking is created,
 * moved, or a class seat is booked – inside the same database transaction).
 *
 * For each booking we plan:
 *   - a "booking confirmation" message, to go out straight away
 *     (not for walk-ins – they're standing at the desk – and not if the
 *     appointment starts within 30 minutes);
 *   - one reminder per active reminder rule (default 24 h and 2 h before),
 *     ONLY if that reminder's send time is still in the future. A booking
 *     made 1 hour ahead gets no 24-hour reminder.
 *
 * Nothing is planned for customers who said STOP.
 *
 * NO DUPLICATES: every planned message has a dedupe key such as
 *   "reminder:<rule id>:2026-11-30T05:00:00.000Z"
 * and the database refuses a second row with the same key for the same
 * booking. Planning twice is therefore harmless. A moved booking has a new
 * start time, so it gets fresh reminders for the new time.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { bookings, customers, reminderRules, scheduledMessages } from "@/lib/db/schema";

const NO_CONFIRMATION_WITHIN_MINUTES = 30;

export interface BookingForMessages {
  id: string;
  businessId: string;
  customerId: string;
  startsAt: Date;
  source: "online" | "phone" | "walk_in";
}

type PlannedRow = typeof scheduledMessages.$inferInsert;
type Rule = { id: string; minutesBefore: number; templateKey: string };

/**
 * The planning RULES as a pure function (no database): which messages a
 * booking should get, given the business's active reminder rules.
 * Used by scheduleMessagesForBooking() and by the demo seed.
 */
export function planMessageRows(booking: BookingForMessages, rules: Rule[], now: Date): PlannedRow[] {
  const startIso = booking.startsAt.toISOString();
  const rows: PlannedRow[] = [];

  const minutesUntilStart = (booking.startsAt.getTime() - now.getTime()) / 60_000;
  if (booking.source !== "walk_in" && minutesUntilStart > NO_CONFIRMATION_WITHIN_MINUTES) {
    rows.push({
      businessId: booking.businessId,
      bookingId: booking.id,
      kind: "booking_received",
      templateKey: "booking_received",
      dedupeKey: `received:${startIso}`,
      sendAt: now,
    });
  }
  for (const rule of rules) {
    const sendAt = new Date(booking.startsAt.getTime() - rule.minutesBefore * 60_000);
    if (sendAt <= now) continue; // too late for this reminder
    rows.push({
      businessId: booking.businessId,
      bookingId: booking.id,
      kind: "reminder",
      reminderRuleId: rule.id,
      templateKey: rule.templateKey,
      dedupeKey: `reminder:${rule.id}:${startIso}`,
      sendAt,
    });
  }
  return rows;
}

export async function scheduleMessagesForBooking(db: DbOrTx, booking: BookingForMessages, now = new Date()) {
  const [customer] = await db
    .select({ optedOutAt: customers.optedOutAt, phone: customers.phone })
    .from(customers)
    .where(eq(customers.id, booking.customerId));
  if (!customer || customer.optedOutAt || !customer.phone) return { planned: 0 };

  const rules = await db
    .select()
    .from(reminderRules)
    .where(and(eq(reminderRules.businessId, booking.businessId), eq(reminderRules.active, true)));
  const rows = planMessageRows(booking, rules, now);
  if (rows.length === 0) return { planned: 0 };

  // onConflictDoNothing: if this exact message is already planned, keep the old one.
  const inserted = await db.insert(scheduledMessages).values(rows).onConflictDoNothing().returning({ id: scheduledMessages.id });
  return { planned: inserted.length };
}

/** Customer said STOP: cancel all their messages that haven't gone out yet. */
export async function skipPendingForCustomer(db: DbOrTx, customerId: string) {
  const ids = (await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.customerId, customerId))).map((b) => b.id);
  if (ids.length === 0) return;
  await db
    .update(scheduledMessages)
    .set({ status: "skipped", lastError: "Customer opted out" })
    .where(and(inArray(scheduledMessages.bookingId, ids), eq(scheduledMessages.status, "pending")));
}
