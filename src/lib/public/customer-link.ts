/**
 * CUSTOMER ACTION LINKS – what a customer can do from the link in their
 * message (https://…/b/<token>), without logging in:
 *   view the booking · Confirm · Cancel · Reschedule · Stop messages
 *
 * Security rules:
 *   - Every action starts from the TOKEN, never from a booking id sent by the
 *     browser, so a link can only ever act on its own booking.
 *   - Tokens are unguessable, stored only as hashes, and stop working when
 *     the appointment starts (see src/lib/security/action-tokens.ts).
 *   - Lookups with unknown tokens are rate-limited per IP address.
 *   - Rescheduling keeps the same services and follows the ONLINE rules
 *     (minimum notice, booking window, slot grid).
 */
import { asc, eq } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { bookingItems, businesses, customers, resources, services } from "@/lib/db/schema";
import { cancelBooking, getAvailableSlots, rescheduleBooking, updateBookingStatus } from "@/lib/booking/bookings";
import type { ItemRequest } from "@/lib/booking/context";
import { BookingError } from "@/lib/booking/errors";
import { getCatalog } from "@/lib/dashboard/queries";
import { setCustomerOptOut } from "@/lib/messaging/settings";
import { findBookingByToken } from "@/lib/security/action-tokens";
import { hitRateLimit } from "@/lib/security/rate-limit";

export const BAD_LINK_LIMIT = { attempts: 30, windowSeconds: 600 };

const expired = () =>
  new BookingError("NOT_FOUND", "This link has expired or isn't valid. Please contact the business if you need help.");

/** Finds the booking for a token, counting failed lookups against the visitor's IP. */
async function bookingFor(db: Db, token: string, ip: string, now: Date) {
  const found = await findBookingByToken(db, token, now);
  if (found) return found.booking;
  const limit = await hitRateLimit(db, `link:bad:${ip}`, BAD_LINK_LIMIT.attempts, BAD_LINK_LIMIT.windowSeconds, now);
  if (!limit.allowed) throw new BookingError("RATE_LIMITED", "Too many attempts. Please try again later.");
  throw expired();
}

export interface LinkView {
  bookingId: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  business: { id: string; name: string; slug: string; phone: string | null; address: string | null; timezone: string; minNoticeMinutes: number; maxAdvanceDays: number; slotStepMinutes: number; type: string };
  customer: { name: string; optedOut: boolean };
  items: { serviceId: string; serviceName: string; resourceId: string; resourceName: string; isClass: boolean }[];
  canConfirm: boolean;
  canCancel: boolean;
  canReschedule: boolean;
}

/** Everything the link page shows. Throws a friendly error for bad/expired links. */
export async function getLinkView(db: Db, token: string, ip: string, now = new Date()): Promise<LinkView> {
  const booking = await bookingFor(db, token, ip, now);
  const [business] = await db.select().from(businesses).where(eq(businesses.id, booking.businessId));
  const [customer] = await db.select().from(customers).where(eq(customers.id, booking.customerId));
  const items = await db
    .select({
      serviceId: bookingItems.serviceId,
      serviceName: services.name,
      resourceId: bookingItems.resourceId,
      resourceName: resources.name,
      classSessionId: bookingItems.classSessionId,
    })
    .from(bookingItems)
    .innerJoin(services, eq(services.id, bookingItems.serviceId))
    .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
    .where(eq(bookingItems.bookingId, booking.id))
    .orderBy(asc(bookingItems.startsAt));

  const active = booking.status === "booked" || booking.status === "confirmed";
  const upcoming = booking.startsAt > now;
  const isClass = items.some((i) => i.classSessionId);
  return {
    bookingId: booking.id,
    status: booking.status,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    business: {
      id: business.id,
      name: business.name,
      slug: business.slug,
      phone: business.phone,
      address: business.address,
      timezone: business.timezone,
      minNoticeMinutes: business.minNoticeMinutes,
      maxAdvanceDays: business.maxAdvanceDays,
      slotStepMinutes: business.slotStepMinutes,
      type: business.type,
    },
    customer: { name: customer.name, optedOut: customer.optedOutAt !== null },
    items: items.map((i) => ({ serviceId: i.serviceId, serviceName: i.serviceName, resourceId: i.resourceId, resourceName: i.resourceName, isClass: !!i.classSessionId })),
    canConfirm: upcoming && booking.status === "booked",
    canCancel: upcoming && active,
    canReschedule: upcoming && active && !isClass,
  };
}

export async function confirmViaLink(db: Db, token: string, ip: string, now = new Date()) {
  const booking = await bookingFor(db, token, ip, now);
  if (booking.status === "confirmed") return booking; // already done
  if (booking.status !== "booked") throw new BookingError("INVALID_STATUS_CHANGE", "This booking can't be confirmed any more.");
  return updateBookingStatus(db, { businessId: booking.businessId, bookingId: booking.id, status: "confirmed", now });
}

export async function cancelViaLink(db: Db, token: string, ip: string, now = new Date()) {
  const booking = await bookingFor(db, token, ip, now);
  return cancelBooking(db, { businessId: booking.businessId, bookingId: booking.id, by: "customer", now });
}

export async function stopMessagesViaLink(db: Db, token: string, ip: string, now = new Date()) {
  const booking = await bookingFor(db, token, ip, now);
  await setCustomerOptOut(db, booking.businessId, booking.customerId, true, now);
}

/** The customer may change staff, but never the services themselves. */
async function checkSameServices(db: DbOrTx, bookingId: string, items: ItemRequest[]) {
  const current = await db
    .select({ serviceId: bookingItems.serviceId })
    .from(bookingItems)
    .where(eq(bookingItems.bookingId, bookingId))
    .orderBy(asc(bookingItems.startsAt));
  const same = current.length === items.length && current.every((c, i) => c.serviceId === items[i].serviceId);
  if (!same) throw new BookingError("INVALID_INPUT", "To change the service itself, please contact the business.");
}

export async function slotsViaLink(db: Db, token: string, ip: string, input: { items: ItemRequest[]; date: string }, now = new Date()) {
  const booking = await bookingFor(db, token, ip, now);
  await checkSameServices(db, booking.id, input.items);
  const [business] = await db.select({ timezone: businesses.timezone }).from(businesses).where(eq(businesses.id, booking.businessId));
  const slots = await getAvailableSlots(db, {
    businessId: booking.businessId,
    items: input.items,
    date: input.date,
    mode: "online",
    ignoreBookingId: booking.id,
    now,
  });
  return { slots, timezone: business.timezone };
}

export async function rescheduleViaLink(
  db: Db,
  token: string,
  ip: string,
  input: { items: ItemRequest[]; startsAt: Date },
  now = new Date(),
) {
  const booking = await bookingFor(db, token, ip, now);
  await checkSameServices(db, booking.id, input.items);
  return rescheduleBooking(db, {
    businessId: booking.businessId,
    bookingId: booking.id,
    startsAt: input.startsAt,
    items: input.items,
    by: "customer",
    now,
  });
}

/** Services + staff that can do them, for the reschedule picker (only this booking's services). */
export async function rescheduleCatalog(db: Db, businessId: string, serviceIds: string[]) {
  const catalog = await getCatalog(db, businessId);
  const svc = catalog.services.filter((s) => serviceIds.includes(s.id));
  const staffIds = new Set(svc.flatMap((s) => s.resourceIds));
  return { services: svc, resources: catalog.resources.filter((r) => staffIds.has(r.id)) };
}
