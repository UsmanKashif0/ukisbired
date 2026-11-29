/**
 * "NEEDS ATTENTION" – re-checking upcoming bookings after a settings change.
 *
 * When the owner changes something that affects availability (working hours,
 * time off, deactivating a staff member, removing a service from someone),
 * existing bookings might no longer fit. We never move or cancel them
 * automatically: a person should call the customer. Instead, each affected
 * booking gets a short reason in `bookings.needs_attention`, which the
 * dashboard shows as a warning.
 *
 * The check is re-run after every such change, so warnings also DISAPPEAR on
 * their own when the problem is fixed (e.g. the time off is deleted).
 */
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import {
  bookingItems,
  bookings,
  businesses,
  classSessions,
  resourceServices,
  resources,
  services,
  timeOff,
  workingHours,
} from "@/lib/db/schema";
import { localToUtc, toLocalParts } from "@/lib/time";

export interface RecheckResult {
  /** Bookings that got a new or changed warning. */
  flagged: number;
  /** Bookings whose warning was removed because the problem is gone. */
  cleared: number;
}

export async function recheckFutureBookings(db: DbOrTx, businessId: string, now = new Date()): Promise<RecheckResult> {
  const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
  if (!business) return { flagged: 0, cleared: 0 };
  const tz = business.timezone;

  // Upcoming, still-active appointment bookings (class seats are handled with the class).
  const rows = await db
    .select({
      bookingId: bookings.id,
      needsAttention: bookings.needsAttention,
      resourceId: bookingItems.resourceId,
      serviceId: bookingItems.serviceId,
      startsAt: bookingItems.startsAt,
      endsAt: bookingItems.endsAt,
    })
    .from(bookingItems)
    .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
    .where(
      and(
        eq(bookings.businessId, businessId),
        inArray(bookings.status, ["booked", "confirmed"]),
        gt(bookings.endsAt, now),
        isNull(bookingItems.classSessionId),
      ),
    )
    .orderBy(asc(bookingItems.startsAt));
  if (rows.length === 0) return { flagged: 0, cleared: 0 };

  // Load everything once, then check in memory.
  const [resourceRows, serviceRows, links, hours, offs, classes] = await Promise.all([
    db.select().from(resources).where(eq(resources.businessId, businessId)),
    db.select().from(services).where(eq(services.businessId, businessId)),
    db.select().from(resourceServices).where(eq(resourceServices.businessId, businessId)),
    db.select().from(workingHours).where(eq(workingHours.businessId, businessId)),
    db.select().from(timeOff).where(and(eq(timeOff.businessId, businessId), gt(timeOff.endsAt, now))),
    db
      .select()
      .from(classSessions)
      .where(and(eq(classSessions.businessId, businessId), eq(classSessions.cancelled, false), gt(classSessions.endsAt, now))),
  ]);
  const resourceById = new Map(resourceRows.map((r) => [r.id, r]));
  const serviceName = new Map(serviceRows.map((s) => [s.id, s.name]));
  const offers = new Set(links.map((l) => `${l.resourceId}:${l.serviceId}`));
  const overlaps = (a1: Date, a2: Date, b1: Date, b2: Date) => a1 < b2 && b1 < a2;

  // Work out the reasons per booking.
  const reasons = new Map<string, { current: string | null; list: string[] }>();
  for (const row of rows) {
    const entry = reasons.get(row.bookingId) ?? { current: row.needsAttention, list: [] };
    reasons.set(row.bookingId, entry);
    const person = resourceById.get(row.resourceId);
    const name = person?.name ?? "This staff member";
    const add = (reason: string) => !entry.list.includes(reason) && entry.list.push(reason);

    if (!person || !person.active) {
      add(`${name} is no longer available`);
      continue;
    }
    if (!offers.has(`${row.resourceId}:${row.serviceId}`)) {
      add(`${name} no longer offers ${serviceName.get(row.serviceId) ?? "this service"}`);
    }

    // Inside a working-hours window on that local day?
    const local = toLocalParts(row.startsAt, tz);
    const fits = hours.some(
      (h) =>
        h.resourceId === row.resourceId &&
        h.weekday === local.weekday &&
        localToUtc(local.date, h.startMinute, tz) <= row.startsAt &&
        row.endsAt <= localToUtc(local.date, h.endMinute, tz),
    );
    if (!fits) add(`${name} is no longer working at this time`);

    for (const off of offs) {
      if (!overlaps(row.startsAt, row.endsAt, off.startsAt, off.endsAt)) continue;
      if (off.resourceId === null) add(`The business is closed at this time${off.reason ? ` (${off.reason})` : ""}`);
      else if (off.resourceId === row.resourceId) add(`${name} is on leave at this time${off.reason ? ` (${off.reason})` : ""}`);
    }
    if (classes.some((c) => c.resourceId === row.resourceId && overlaps(row.startsAt, row.endsAt, c.startsAt, c.endsAt))) {
      add(`${name} is teaching a class at this time`);
    }
  }

  // Save only what changed.
  let flagged = 0;
  let cleared = 0;
  for (const [bookingId, { current, list }] of reasons) {
    const next = list.length ? `${list.join(". ")}. Please call the customer to reschedule.` : null;
    if (next === current) continue;
    await db.update(bookings).set({ needsAttention: next }).where(eq(bookings.id, bookingId));
    if (next) flagged++;
    else cleared++;
  }
  return { flagged, cleared };
}
