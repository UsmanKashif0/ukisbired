/**
 * Gym class timetable: create class sessions (optionally repeating weekly),
 * change a session's capacity, or cancel a session.
 */
import { and, count, eq, gt, inArray, lt } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { bookingItems, bookings, businesses, classSessions, resources, scheduledMessages, services } from "@/lib/db/schema";
import { addDays, addMinutes, formatLocalDate, hhmmToMinute, localToUtc } from "@/lib/time";
import { recheckFutureBookings } from "./attention";
import { SettingsError } from "./errors";

export interface NewClassInput {
  serviceId: string;
  resourceId: string; // trainer
  date: string; // first date, "2026-12-07"
  startTime: string; // "07:00"
  capacity?: number | null; // defaults to the service's class size
  repeatWeeks: number; // 1 = just this date, 8 = this date + 7 more weeks
}

/**
 * Creates the sessions. Dates where the trainer is already busy (another
 * class or a 1-on-1 appointment) are skipped and reported, not double-booked.
 */
export async function createClassSessions(db: Db, businessId: string, input: NewClassInput, now = new Date()) {
  const [service] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, input.serviceId), eq(services.businessId, businessId)));
  if (!service || service.kind !== "class") throw new SettingsError("Please choose a class");
  const [trainer] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, input.resourceId), eq(resources.businessId, businessId), eq(resources.active, true)));
  if (!trainer) throw new SettingsError("Please choose a trainer");

  const weeks = Number(input.repeatWeeks);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 26) throw new SettingsError("Repeat for 1 to 26 weeks");
  const capacity = Number(input.capacity ?? service.defaultCapacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw new SettingsError("Class size must be between 1 and 500");
  let startMinute: number;
  try {
    startMinute = hhmmToMinute(input.startTime);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("bad date");
  } catch {
    throw new SettingsError("Please enter a valid date and start time");
  }

  const [{ timezone }] = await db.select({ timezone: businesses.timezone }).from(businesses).where(eq(businesses.id, businessId));
  const created: Date[] = [];
  const skipped: { date: string; reason: string }[] = [];

  await db.transaction(async (tx) => {
    for (let week = 0; week < weeks; week++) {
      const date = addDays(input.date, week * 7);
      const startsAt = localToUtc(date, startMinute, timezone);
      const endsAt = addMinutes(startsAt, service.durationMinutes);
      const label = formatLocalDate(startsAt, timezone);
      if (startsAt <= now) {
        skipped.push({ date: label, reason: "in the past" });
        continue;
      }
      const [clash] = await tx
        .select({ id: classSessions.id })
        .from(classSessions)
        .where(
          and(
            eq(classSessions.resourceId, trainer.id),
            eq(classSessions.cancelled, false),
            lt(classSessions.startsAt, endsAt),
            gt(classSessions.endsAt, startsAt),
          ),
        );
      const [busy] = await tx
        .select({ id: bookingItems.id })
        .from(bookingItems)
        .where(
          and(
            eq(bookingItems.resourceId, trainer.id),
            eq(bookingItems.blocksTime, true),
            lt(bookingItems.startsAt, endsAt),
            gt(bookingItems.endsAt, startsAt),
          ),
        );
      if (clash || busy) {
        skipped.push({ date: label, reason: `${trainer.name} is busy` });
        continue;
      }
      await tx.insert(classSessions).values({ businessId, serviceId: service.id, resourceId: trainer.id, startsAt, endsAt, capacity });
      created.push(startsAt);
    }
  });
  return { created: created.length, skipped };
}

/** Change how many spots a class has. Can't go below the number already booked. */
export async function updateClassCapacity(db: Db, businessId: string, classSessionId: string, capacity: number) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw new SettingsError("Class size must be between 1 and 500");
  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(classSessions)
      .where(and(eq(classSessions.id, classSessionId), eq(classSessions.businessId, businessId)))
      .for("update");
    if (!session) throw new SettingsError("Class not found");
    const [{ taken }] = await tx
      .select({ taken: count() })
      .from(bookingItems)
      .where(and(eq(bookingItems.classSessionId, session.id), eq(bookingItems.active, true)));
    if (capacity < taken) throw new SettingsError(`${taken} people are already booked, so the class needs at least ${taken} spots`);
    await tx.update(classSessions).set({ capacity }).where(eq(classSessions.id, session.id));
    return { capacity, taken };
  });
}

/**
 * Cancel a class. Everyone booked in it is cancelled too (so they get no
 * reminders), and each booking is marked so staff remember to tell them.
 * Returns the people to contact.
 */
export async function cancelClassSession(db: Db, businessId: string, classSessionId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(classSessions)
      .where(and(eq(classSessions.id, classSessionId), eq(classSessions.businessId, businessId)))
      .for("update");
    if (!session) throw new SettingsError("Class not found");
    if (session.cancelled) return { affectedBookings: 0 };

    await tx.update(classSessions).set({ cancelled: true }).where(eq(classSessions.id, session.id));

    const seats = await tx
      .select({ bookingId: bookingItems.bookingId })
      .from(bookingItems)
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(
        and(
          eq(bookingItems.classSessionId, session.id),
          eq(bookingItems.active, true),
          inArray(bookings.status, ["booked", "confirmed"]),
        ),
      );
    const ids = seats.map((s) => s.bookingId);
    if (ids.length) {
      await tx
        .update(bookings)
        .set({
          status: "cancelled",
          cancelledAt: now,
          cancelledBy: "staff",
          updatedAt: now,
          needsAttention: "The class was cancelled. Please let the customer know.",
        })
        .where(inArray(bookings.id, ids));
      await tx.update(bookingItems).set({ active: false }).where(inArray(bookingItems.bookingId, ids));
      await tx
        .update(scheduledMessages)
        .set({ status: "skipped" })
        .where(and(inArray(scheduledMessages.bookingId, ids), eq(scheduledMessages.status, "pending")));
    }
    // The trainer is free again for 1-on-1s: clear "teaching a class" warnings.
    await recheckFutureBookings(tx, businessId, now);
    return { affectedBookings: ids.length };
  });
}
