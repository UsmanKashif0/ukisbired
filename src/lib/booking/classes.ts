/**
 * GROUP CLASSES (gym): booking a seat in a class session.
 *
 * Capacity safety: before counting seats we LOCK the class session row
 * ("SELECT ... FOR UPDATE"). If two receptionists add someone to the last
 * seat at the same moment, the second one waits for the first to finish,
 * then sees the class is full. So a class can never go over capacity.
 *
 * A full class "closes" automatically: listClassSessions() reports isFull,
 * and bookClassSeat() refuses new seats. A cancellation frees a seat again.
 */
import { and, asc, count, eq, gte, lt } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { bookingItems, bookings, classSessions, resources, services } from "@/lib/db/schema";
import { scheduleMessagesForBooking } from "@/lib/messaging/schedule";
import { findOrCreateCustomer, type CustomerInput } from "./customers";
import { BookingError } from "./errors";
import { STAFF_PAST_GRACE_MINUTES } from "./rules";
import type { BookingSource } from "./bookings";

export interface ClassSeatInput {
  businessId: string;
  classSessionId: string;
  customer: CustomerInput;
  source: BookingSource;
  now?: Date;
}

export async function bookClassSeat(db: Db, input: ClassSeatInput) {
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    // 1. Lock the class so seat counting is safe.
    const [session] = await tx
      .select()
      .from(classSessions)
      .where(and(eq(classSessions.id, input.classSessionId), eq(classSessions.businessId, input.businessId)))
      .for("update");
    if (!session) throw new BookingError("NOT_FOUND", "Class not found");
    if (session.cancelled) throw new BookingError("CLASS_CANCELLED", "This class has been cancelled");

    const [service] = await tx.select().from(services).where(eq(services.id, session.serviceId));
    if (input.source === "online" && !service.bookableOnline) {
      throw new BookingError("SERVICE_NOT_AVAILABLE", "Classes can only be booked by calling us");
    }
    const latestStart = now.getTime() - STAFF_PAST_GRACE_MINUTES * 60_000;
    if (session.startsAt.getTime() < latestStart) {
      throw new BookingError("IN_THE_PAST", "This class has already started");
    }

    // 2. Count taken seats.
    const [{ taken }] = await tx
      .select({ taken: count() })
      .from(bookingItems)
      .where(and(eq(bookingItems.classSessionId, session.id), eq(bookingItems.active, true)));
    if (taken >= session.capacity) {
      throw new BookingError("CLASS_FULL", `This class is full (${session.capacity} of ${session.capacity} spots taken)`);
    }

    // 3. The same person can't take two seats in one class.
    const customer = await findOrCreateCustomer(tx, input.businessId, input.customer, {
      updateName: input.source !== "online",
    });
    const [already] = await tx
      .select({ id: bookingItems.id })
      .from(bookingItems)
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(
        and(
          eq(bookingItems.classSessionId, session.id),
          eq(bookingItems.active, true),
          eq(bookings.customerId, customer.id),
        ),
      );
    if (already) throw new BookingError("ALREADY_IN_CLASS", `${customer.name} is already booked in this class`);

    // 4. Save the booking and its seat.
    const [booking] = await tx
      .insert(bookings)
      .values({
        businessId: input.businessId,
        customerId: customer.id,
        source: input.source,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const [item] = await tx
      .insert(bookingItems)
      .values({
        businessId: input.businessId,
        bookingId: booking.id,
        serviceId: session.serviceId,
        resourceId: session.resourceId,
        classSessionId: session.id,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        blocksTime: false, // many people share a class, so a seat doesn't block the trainer
      })
      .returning();

    await scheduleMessagesForBooking(tx, booking, now);
    return { booking, items: [item], customer, seatsLeft: session.capacity - taken - 1 };
  });
}

export interface ClassSessionSummary {
  id: string;
  serviceName: string;
  trainerName: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  seatsTaken: number;
  seatsLeft: number;
  isFull: boolean;
  cancelled: boolean;
}

/** Class sessions between two moments, with how many seats are left. */
export async function listClassSessions(
  db: DbOrTx,
  businessId: string,
  from: Date,
  to: Date,
): Promise<ClassSessionSummary[]> {
  const rows = await db
    .select({
      id: classSessions.id,
      serviceName: services.name,
      trainerName: resources.name,
      startsAt: classSessions.startsAt,
      endsAt: classSessions.endsAt,
      capacity: classSessions.capacity,
      cancelled: classSessions.cancelled,
    })
    .from(classSessions)
    .innerJoin(services, eq(services.id, classSessions.serviceId))
    .innerJoin(resources, eq(resources.id, classSessions.resourceId))
    .where(
      and(
        eq(classSessions.businessId, businessId),
        gte(classSessions.startsAt, from),
        lt(classSessions.startsAt, to),
      ),
    )
    .orderBy(asc(classSessions.startsAt));
  if (rows.length === 0) return [];

  const seatCounts = await db
    .select({ id: bookingItems.classSessionId, taken: count() })
    .from(bookingItems)
    .innerJoin(classSessions, eq(classSessions.id, bookingItems.classSessionId))
    .where(
      and(
        eq(bookingItems.businessId, businessId),
        eq(bookingItems.active, true),
        gte(classSessions.startsAt, from),
        lt(classSessions.startsAt, to),
      ),
    )
    .groupBy(bookingItems.classSessionId);
  const takenById = new Map(seatCounts.map((s) => [s.id, s.taken]));

  return rows.map((r) => {
    const seatsTaken = takenById.get(r.id) ?? 0;
    return {
      ...r,
      seatsTaken,
      seatsLeft: Math.max(0, r.capacity - seatsTaken),
      isFull: seatsTaken >= r.capacity,
    };
  });
}
