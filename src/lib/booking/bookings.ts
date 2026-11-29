/**
 * THE BOOKING ENGINE – everything that creates or changes a booking.
 *
 * Every operation runs inside a database TRANSACTION: either all of its
 * changes are saved, or none are. That is what makes "reschedule = free the
 * old slot + take the new one" safe: if the new slot fails, the old booking
 * is untouched.
 *
 * Double booking is stopped in two layers:
 *   1. We check availability before saving (gives friendly messages).
 *   2. The database's "no overlap" rule rejects the loser of a true race
 *      (two people pressing Book at the same instant). We then retry once with
 *      fresh data – for "any available" that may find another free person –
 *      or tell the customer "Sorry, that slot was just taken".
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import {
  PG_DEADLOCK,
  PG_EXCLUSION_VIOLATION,
  PG_SERIALIZATION_FAILURE,
  PG_UNIQUE_VIOLATION,
  pgErrorCode,
} from "@/lib/db/errors";
import { bookingItems, bookingStatus, bookings, scheduledMessages } from "@/lib/db/schema";
import { scheduleMessagesForBooking } from "@/lib/messaging/schedule";
import { updateTokenExpiry } from "@/lib/security/action-tokens";
import { startOfLocalDay, toLocalParts, type LocalDate } from "@/lib/time";
import { computeSlots, planAt, type PlannedItem, type Slot } from "./availability";
import {
  loadBusiness,
  loadResourceDays,
  loadServiceRequests,
  type ItemRequest,
} from "./context";
import { findOrCreateCustomer, type CustomerInput } from "./customers";
import { BookingError } from "./errors";
import { checkStartTime, earliestStart, lastBookableDate, type BookingMode } from "./rules";

export type BookingStatus = (typeof bookingStatus.enumValues)[number];
export type BookingSource = "online" | "phone" | "walk_in";
export type Booking = typeof bookings.$inferSelect;
export type BookingItem = typeof bookingItems.$inferSelect;

const MAX_ATTEMPTS = 4;

const slotTaken = () =>
  new BookingError("SLOT_TAKEN", "Sorry, that time was just booked by someone else. Please choose another time.");
const slotUnavailable = () =>
  new BookingError("SLOT_UNAVAILABLE", "That time is not available. Please choose another time.");

/** Database errors that mean "someone else was booking at the same moment – try again". */
const RETRYABLE = new Set([PG_EXCLUSION_VIOLATION, PG_UNIQUE_VIOLATION, PG_DEADLOCK, PG_SERIALIZATION_FAILURE]);

/**
 * Runs `fn` and, if the database reports a clash with another booking made at
 * the same moment, waits a few random milliseconds and runs it again with
 * fresh data (for "any available" that usually finds another free person).
 */
async function withConflictRetry<T>(fn: (attempt: number) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      const code = pgErrorCode(err);
      if (code && RETRYABLE.has(code) && attempt < MAX_ATTEMPTS) {
        // Random pause so two clashing requests don't collide again immediately.
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * attempt));
        continue;
      }
      if (code === PG_EXCLUSION_VIOLATION || code === PG_DEADLOCK || code === PG_SERIALIZATION_FAILURE) throw slotTaken();
      throw err;
    }
  }
}

// ===========================================================================
// AVAILABLE SLOTS
// ===========================================================================

export interface SlotQuery {
  businessId: string;
  /** Services in order (salon: [Haircut, Facial]). resourceId = chosen staff, or empty for "any". */
  items: ItemRequest[];
  date: LocalDate;
  mode: BookingMode;
  now?: Date;
  /** When rescheduling: treat this booking's current time as free. */
  ignoreBookingId?: string;
}

/** Every start time on `date` where the whole booking genuinely fits. */
export async function getAvailableSlots(db: DbOrTx, q: SlotQuery): Promise<Slot[]> {
  const now = q.now ?? new Date();
  const business = await loadBusiness(db, q.businessId);
  const today = toLocalParts(now, business.timezone).date;
  if (q.date < today) return [];
  if (q.mode === "online" && q.date > lastBookableDate(business, now)) return [];

  const { requests } = await loadServiceRequests(db, business.id, q.items, {
    online: q.mode === "online" && !q.ignoreBookingId,
  });
  const resourceIds = [...new Set(requests.flatMap((r) => r.candidates))];
  const days = await loadResourceDays(db, business, q.date, resourceIds, {
    ignoreBookingId: q.ignoreBookingId,
  });

  return computeSlots(requests, days, {
    stepMinutes: business.slotStepMinutes,
    dayStart: startOfLocalDay(q.date, business.timezone),
    earliestStart: earliestStart(business, q.mode, now),
  });
}

// ===========================================================================
// CREATE
// ===========================================================================

export interface CreateBookingInput {
  businessId: string;
  customer: CustomerInput;
  items: ItemRequest[];
  startsAt: Date;
  source: BookingSource;
  now?: Date;
}

export interface BookingWithItems {
  booking: Booking;
  items: BookingItem[];
}

export async function createBooking(db: Db, input: CreateBookingInput) {
  const now = input.now ?? new Date();
  const mode: BookingMode = input.source === "online" ? "online" : "staff";

  return withConflictRetry((attempt) =>
    db.transaction(async (tx) => {
      const business = await loadBusiness(tx, input.businessId);
      checkStartTime(business, input.startsAt, mode, now);

      const { requests } = await loadServiceRequests(tx, business.id, input.items, {
        online: mode === "online",
      });
      const date = toLocalParts(input.startsAt, business.timezone).date;
      const resourceIds = [...new Set(requests.flatMap((r) => r.candidates))];
      const days = await loadResourceDays(tx, business, date, resourceIds);

      const plan = planAt(input.startsAt, requests, days);
      if (!plan) throw attempt > 1 ? slotTaken() : slotUnavailable();

      const customer = await findOrCreateCustomer(tx, business.id, input.customer, {
        updateName: mode === "staff",
      });
      const recoveredFromBookingId = await findRecoverableCancellation(tx, business.id, plan, customer.id, now);

      const [booking] = await tx
        .insert(bookings)
        .values({
          businessId: business.id,
          customerId: customer.id,
          source: input.source,
          status: "booked",
          startsAt: plan[0].startsAt,
          endsAt: plan[plan.length - 1].endsAt,
          recoveredFromBookingId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const items = await tx
        .insert(bookingItems)
        .values(plan.map((p) => ({ ...p, businessId: business.id, bookingId: booking.id })))
        .returning();

      // Plan the confirmation message and reminders (same transaction).
      await scheduleMessagesForBooking(tx, { ...booking, customerId: customer.id }, now);
      return { booking, items, customer };
    }),
  );
}

/**
 * "Slots recovered": did this new booking take time that someone else had
 * CANCELLED in advance? If so, return that cancelled booking's id.
 * Each cancelled booking can be recovered only once, and a customer
 * re-booking their own cancelled slot doesn't count.
 */
async function findRecoverableCancellation(
  tx: DbOrTx,
  businessId: string,
  plan: PlannedItem[],
  customerId: string,
  now: Date,
): Promise<string | null> {
  for (const item of plan) {
    const [match] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(bookingItems, eq(bookingItems.bookingId, bookings.id))
      .where(
        and(
          eq(bookings.businessId, businessId),
          eq(bookings.status, "cancelled"),
          ne(bookings.customerId, customerId),
          isNull(bookingItems.classSessionId),
          eq(bookingItems.resourceId, item.resourceId),
          lt(bookingItems.startsAt, item.endsAt),
          gt(bookingItems.endsAt, item.startsAt),
          lt(bookings.cancelledAt, bookings.startsAt), // cancelled in advance
          lte(bookings.cancelledAt, now),
          sql`NOT EXISTS (
            SELECT 1 FROM ${bookings} AS r
            WHERE r.recovered_from_booking_id = ${bookings.id} AND r.status <> 'cancelled'
          )`,
        ),
      )
      .orderBy(desc(bookings.cancelledAt))
      .limit(1);
    if (match) return match.id;
  }
  return null;
}

// ===========================================================================
// CANCEL
// ===========================================================================

export interface CancelInput {
  businessId: string;
  bookingId: string;
  by: "customer" | "staff";
  now?: Date;
}

/** Cancels a booking and frees its slot / class seat. Safe to call twice. */
export async function cancelBooking(db: Db, input: CancelInput): Promise<Booking> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const booking = await lockBooking(tx, input.businessId, input.bookingId);
    if (booking.status === "cancelled") return booking; // already done – nothing to do

    if (["arrived", "completed", "no_show"].includes(booking.status)) {
      throw new BookingError("INVALID_STATUS_CHANGE", "This appointment has already happened and can't be cancelled");
    }
    if (input.by === "customer" && now >= booking.startsAt) {
      throw new BookingError("IN_THE_PAST", "This appointment has already started. Please call us.");
    }

    const [updated] = await tx
      .update(bookings)
      // A cancelled booking no longer needs attention.
      .set({ status: "cancelled", cancelledAt: now, cancelledBy: input.by, updatedAt: now, needsAttention: null })
      .where(eq(bookings.id, booking.id))
      .returning();

    // Free the time (and class seat) so someone else can book it.
    await tx
      .update(bookingItems)
      .set({ active: false, blocksTime: false })
      .where(eq(bookingItems.bookingId, booking.id));

    // Don't send reminders for a cancelled booking.
    await skipPendingMessages(tx, booking.id);
    return updated;
  });
}

// ===========================================================================
// RESCHEDULE / EDIT
// ===========================================================================

export interface RescheduleInput {
  businessId: string;
  bookingId: string;
  startsAt: Date;
  /** New list of services/staff. Leave out to keep the same services with the same staff. */
  items?: ItemRequest[];
  by: "customer" | "staff";
  now?: Date;
}

/** The services + staff of an existing booking, as item requests (same staff kept). */
export async function currentItemRequests(db: DbOrTx, bookingId: string): Promise<ItemRequest[]> {
  const items = await db
    .select()
    .from(bookingItems)
    .where(eq(bookingItems.bookingId, bookingId))
    .orderBy(asc(bookingItems.startsAt));
  if (items.some((i) => i.classSessionId)) {
    throw new BookingError("INVALID_INPUT", "Class bookings can't be moved. Cancel and book another class instead.");
  }
  return items.map((i) => ({ serviceId: i.serviceId, resourceId: i.resourceId }));
}

/**
 * Moves a booking to a new time (and optionally new services/staff).
 * ATOMIC: the old slot is released and the new one taken in ONE transaction.
 */
export async function rescheduleBooking(db: Db, input: RescheduleInput): Promise<BookingWithItems> {
  const now = input.now ?? new Date();
  const mode: BookingMode = input.by === "customer" ? "online" : "staff";

  return withConflictRetry((attempt) =>
    db.transaction(async (tx) => {
      const booking = await lockBooking(tx, input.businessId, input.bookingId);
      if (booking.status !== "booked" && booking.status !== "confirmed") {
        throw new BookingError("INVALID_STATUS_CHANGE", `A ${booking.status.replace("_", "-")} booking can't be moved`);
      }
      if (input.by === "customer" && now >= booking.startsAt) {
        throw new BookingError("IN_THE_PAST", "This appointment has already started. Please call us.");
      }

      const business = await loadBusiness(tx, input.businessId);
      checkStartTime(business, input.startsAt, mode, now);

      const itemRequests = input.items ?? (await currentItemRequests(tx, booking.id));
      const { requests } = await loadServiceRequests(tx, business.id, itemRequests, { online: false });
      const date = toLocalParts(input.startsAt, business.timezone).date;
      const resourceIds = [...new Set(requests.flatMap((r) => r.candidates))];
      // Pretend this booking's current slot is already free while planning.
      const days = await loadResourceDays(tx, business, date, resourceIds, { ignoreBookingId: booking.id });

      const plan = planAt(input.startsAt, requests, days);
      if (!plan) throw attempt > 1 ? slotTaken() : slotUnavailable();

      // Release old slot + take new slot (same transaction = all-or-nothing).
      await tx.delete(bookingItems).where(eq(bookingItems.bookingId, booking.id));
      const items = await tx
        .insert(bookingItems)
        .values(plan.map((p) => ({ ...p, businessId: business.id, bookingId: booking.id })))
        .returning();

      const customerChoseIt = input.by === "customer";
      const [updated] = await tx
        .update(bookings)
        .set({
          startsAt: plan[0].startsAt,
          endsAt: plan[plan.length - 1].endsAt,
          // A customer who picks a new time themselves has effectively confirmed it.
          status: customerChoseIt ? "confirmed" : booking.status,
          confirmedAt: customerChoseIt ? now : booking.confirmedAt,
          needsAttention: null,
          updatedAt: now,
        })
        .where(eq(bookings.id, booking.id))
        .returning();

      // Reminders for the old time are no longer valid.
      // If the TIME changed, old reminders are wrong: plan new ones for the new
      // time, and keep the customer's links working until the new start time.
      // (If only the services/staff changed, the existing reminders stay.)
      if (updated.startsAt.getTime() !== booking.startsAt.getTime()) {
        await skipPendingMessages(tx, booking.id);
        await scheduleMessagesForBooking(tx, updated, now);
        await updateTokenExpiry(tx, booking.id, updated.startsAt);
      }
      return { booking: updated, items };
    }),
  );
}

// ===========================================================================
// STATUS CHANGES (confirmed / arrived / completed / no-show)
// ===========================================================================

/** Staff can't mark arrival / completion / no-show more than this long before the start. */
export const STATUS_EARLY_LIMIT_MINUTES = 120;

export interface StatusInput {
  businessId: string;
  bookingId: string;
  status: Exclude<BookingStatus, "cancelled">;
  now?: Date;
}

/**
 * Changes the status of an active booking. Staff can also undo mistakes
 * (e.g. no-show -> arrived). Cancelling goes through cancelBooking() so the
 * slot is freed properly; a cancelled booking can't be reopened because its
 * slot may already belong to someone else.
 */
export async function updateBookingStatus(db: Db, input: StatusInput): Promise<Booking> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const booking = await lockBooking(tx, input.businessId, input.bookingId);
    if (booking.status === input.status) return booking;
    if (booking.status === "cancelled") {
      throw new BookingError("INVALID_STATUS_CHANGE", "Cancelled bookings can't be reopened. Please create a new booking.");
    }
    const visitStatuses: BookingStatus[] = ["arrived", "completed", "no_show"];
    if (
      visitStatuses.includes(input.status) &&
      now.getTime() < booking.startsAt.getTime() - STATUS_EARLY_LIMIT_MINUTES * 60_000
    ) {
      throw new BookingError("INVALID_STATUS_CHANGE", "This appointment is still more than 2 hours away");
    }

    const [updated] = await tx
      .update(bookings)
      .set({
        status: input.status,
        confirmedAt: input.status === "confirmed" ? (booking.confirmedAt ?? now) : booking.confirmedAt,
        updatedAt: now,
      })
      .where(eq(bookings.id, booking.id))
      .returning();
    return updated;
  });
}

// ===========================================================================
// Shared helpers
// ===========================================================================

/** Loads a booking and LOCKS its row until the transaction ends, so two
 *  changes to the same booking (e.g. cancel + reschedule) can't interleave. */
async function lockBooking(tx: DbOrTx, businessId: string, bookingId: string): Promise<Booking> {
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
    .for("update");
  if (!booking) throw new BookingError("NOT_FOUND", "Booking not found");
  return booking;
}

async function skipPendingMessages(tx: DbOrTx, bookingId: string) {
  await tx
    .update(scheduledMessages)
    .set({ status: "skipped" })
    .where(
      and(eq(scheduledMessages.bookingId, bookingId), inArray(scheduledMessages.status, ["pending"])),
    );
}
