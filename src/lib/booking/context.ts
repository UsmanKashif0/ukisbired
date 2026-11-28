/**
 * Loads the facts the availability maths needs from the database:
 * the business's rules, the requested services and who can do them,
 * and each staff member's working hours + busy times for one day.
 */
import { and, asc, eq, gt, inArray, isNull, lt, ne, or } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import {
  bookingItems,
  businesses,
  classSessions,
  resourceServices,
  resources,
  services,
  timeOff,
  workingHours,
} from "@/lib/db/schema";
import { addDays, localToUtc, startOfLocalDay, weekdayOf, type LocalDate } from "@/lib/time";
import type { Interval, ResourceDay, ServiceRequest } from "./availability";
import { BookingError } from "./errors";

export type Business = typeof businesses.$inferSelect;
export type Service = typeof services.$inferSelect;

export async function loadBusiness(db: DbOrTx, businessId: string): Promise<Business> {
  const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
  if (!business) throw new BookingError("NOT_FOUND", "Business not found");
  return business;
}

export interface ItemRequest {
  serviceId: string;
  /** A specific staff member, or undefined/null for "any available". */
  resourceId?: string | null;
}

/**
 * Turns "Haircut with Sana, then Facial with anyone" into ServiceRequests
 * (duration + list of allowed staff), checking everything belongs to this
 * business and can be booked this way.
 */
export async function loadServiceRequests(
  db: DbOrTx,
  businessId: string,
  items: ItemRequest[],
  opts: { online: boolean },
): Promise<{ requests: ServiceRequest[]; services: Service[] }> {
  if (items.length === 0) throw new BookingError("INVALID_INPUT", "Please choose a service");
  if (items.length > 5) throw new BookingError("INVALID_INPUT", "At most 5 services per booking");

  const serviceIds = [...new Set(items.map((i) => i.serviceId))];
  const serviceRows = await db
    .select()
    .from(services)
    .where(and(eq(services.businessId, businessId), inArray(services.id, serviceIds)));
  const byId = new Map(serviceRows.map((s) => [s.id, s]));

  // Who can do each service (active staff only), in the business's display order.
  const links = await db
    .select({ serviceId: resourceServices.serviceId, resourceId: resources.id })
    .from(resourceServices)
    .innerJoin(resources, eq(resources.id, resourceServices.resourceId))
    .where(
      and(
        eq(resourceServices.businessId, businessId),
        inArray(resourceServices.serviceId, serviceIds),
        eq(resources.active, true),
      ),
    )
    .orderBy(asc(resources.sortOrder), asc(resources.name));

  const requests = items.map((item): ServiceRequest => {
    const service = byId.get(item.serviceId);
    if (!service || !service.active) {
      throw new BookingError("SERVICE_NOT_AVAILABLE", "This service is not available");
    }
    if (service.kind === "class") {
      throw new BookingError("INVALID_INPUT", `"${service.name}" is a class – pick a class session instead`);
    }
    if (opts.online && !service.bookableOnline) {
      throw new BookingError(
        "SERVICE_NOT_AVAILABLE",
        `"${service.name}" can only be booked by calling us`,
      );
    }
    const capable = links.filter((l) => l.serviceId === service.id).map((l) => l.resourceId);
    let candidates = capable;
    if (item.resourceId) {
      if (!capable.includes(item.resourceId)) {
        throw new BookingError("INVALID_INPUT", `The chosen staff member doesn't offer "${service.name}"`);
      }
      candidates = [item.resourceId];
    }
    if (candidates.length === 0) {
      throw new BookingError("SERVICE_NOT_AVAILABLE", `Nobody is currently offering "${service.name}"`);
    }
    return { serviceId: service.id, durationMinutes: service.durationMinutes, candidates };
  });

  return { requests, services: serviceRows };
}

/**
 * For one LOCAL date, build each staff member's day: working windows and busy times.
 * `ignoreBookingId` lets a reschedule pretend its own current slot is free.
 */
export async function loadResourceDays(
  db: DbOrTx,
  business: Business,
  date: LocalDate,
  resourceIds: string[],
  opts: { ignoreBookingId?: string } = {},
): Promise<Map<string, ResourceDay>> {
  const days = new Map<string, ResourceDay>();
  if (resourceIds.length === 0) return days;
  const tz = business.timezone;
  const dayStart = startOfLocalDay(date, tz);
  const dayEnd = startOfLocalDay(addDays(date, 1), tz);
  const weekday = weekdayOf(date);

  for (const id of resourceIds) days.set(id, { resourceId: id, windows: [], busy: [] });
  const span = (a: Date, b: Date): Interval => ({ start: a.getTime(), end: b.getTime() });

  // 1. Working hours for this weekday -> UTC windows for this date.
  const hours = await db
    .select()
    .from(workingHours)
    .where(
      and(
        eq(workingHours.businessId, business.id),
        inArray(workingHours.resourceId, resourceIds),
        eq(workingHours.weekday, weekday),
      ),
    );
  for (const h of hours) {
    days.get(h.resourceId)?.windows.push(
      span(localToUtc(date, h.startMinute, tz), localToUtc(date, h.endMinute, tz)),
    );
  }

  // 2. Existing appointments that block time.
  const itemConditions = [
    eq(bookingItems.businessId, business.id),
    inArray(bookingItems.resourceId, resourceIds),
    eq(bookingItems.blocksTime, true),
    lt(bookingItems.startsAt, dayEnd),
    gt(bookingItems.endsAt, dayStart),
  ];
  if (opts.ignoreBookingId) itemConditions.push(ne(bookingItems.bookingId, opts.ignoreBookingId));
  const items = await db
    .select({ resourceId: bookingItems.resourceId, startsAt: bookingItems.startsAt, endsAt: bookingItems.endsAt })
    .from(bookingItems)
    .where(and(...itemConditions));
  for (const i of items) days.get(i.resourceId)?.busy.push(span(i.startsAt, i.endsAt));

  // 3. Group classes the person teaches.
  const classes = await db
    .select({ resourceId: classSessions.resourceId, startsAt: classSessions.startsAt, endsAt: classSessions.endsAt })
    .from(classSessions)
    .where(
      and(
        eq(classSessions.businessId, business.id),
        inArray(classSessions.resourceId, resourceIds),
        eq(classSessions.cancelled, false),
        lt(classSessions.startsAt, dayEnd),
        gt(classSessions.endsAt, dayStart),
      ),
    );
  for (const c of classes) days.get(c.resourceId)?.busy.push(span(c.startsAt, c.endsAt));

  // 4. Time off: the person's own, plus whole-business closures (resource_id is NULL).
  const offs = await db
    .select({ resourceId: timeOff.resourceId, startsAt: timeOff.startsAt, endsAt: timeOff.endsAt })
    .from(timeOff)
    .where(
      and(
        eq(timeOff.businessId, business.id),
        or(isNull(timeOff.resourceId), inArray(timeOff.resourceId, resourceIds)),
        lt(timeOff.startsAt, dayEnd),
        gt(timeOff.endsAt, dayStart),
      ),
    );
  for (const o of offs) {
    const targets = o.resourceId ? [o.resourceId] : resourceIds;
    for (const id of targets) days.get(id)?.busy.push(span(o.startsAt, o.endsAt));
  }

  return days;
}
