/**
 * PUBLIC ONLINE BOOKING (no login) – the logic behind /book/<slug>.
 *
 * Customers only ever see services that are active, bookable online and
 * have at least one active staff member. Every booking goes through the same
 * booking engine as staff bookings (so double booking is impossible), with
 * the online rules (minimum notice, booking window, slot grid).
 *
 * Spam protection, in order:
 *   1. honeypot: a hidden field real people never fill in
 *   2. timing ticket: the form must be open at least 3 seconds (see form-token.ts)
 *   3. optional Cloudflare Turnstile (only if its keys are set)
 *   4. rate limits per IP address and per phone number
 *   5. at most MAX_UPCOMING_PER_PHONE upcoming online bookings per phone number
 */
import { and, asc, count, eq, gt, inArray } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { bookings, businesses, customers, resourceServices, resources, services } from "@/lib/db/schema";
import { normalizePkPhone } from "@/lib/phone";
import { checkFormToken } from "@/lib/security/form-token";
import { hitRateLimit } from "@/lib/security/rate-limit";
import { verifyTurnstile } from "@/lib/security/turnstile";
import { createBooking, getAvailableSlots } from "@/lib/booking/bookings";
import type { ItemRequest } from "@/lib/booking/context";
import { BookingError } from "@/lib/booking/errors";

export const LIMITS = {
  slotLookupsPerIpPer10Min: 200,
  bookingAttemptsPerIpPerHour: 10,
  bookingAttemptsPerPhonePerDay: 6,
  maxUpcomingPerPhone: 3,
};

export type PublicBusiness = typeof businesses.$inferSelect;

/** The business behind a booking link, or null if the link is wrong. */
export async function findBusinessBySlug(db: DbOrTx, slug: string): Promise<PublicBusiness | null> {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return null;
  const [b] = await db.select().from(businesses).where(eq(businesses.slug, slug));
  return b ?? null;
}

/** What a customer may book online, and with whom. */
export async function getPublicCatalog(db: DbOrTx, businessId: string) {
  const [serviceRows, resourceRows, links, phoneOnlyClasses] = await Promise.all([
    db
      .select()
      .from(services)
      .where(
        and(
          eq(services.businessId, businessId),
          eq(services.active, true),
          eq(services.bookableOnline, true),
          eq(services.kind, "appointment"),
        ),
      )
      .orderBy(asc(services.sortOrder), asc(services.name)),
    db
      .select({ id: resources.id, name: resources.name, title: resources.title })
      .from(resources)
      .where(and(eq(resources.businessId, businessId), eq(resources.active, true)))
      .orderBy(asc(resources.sortOrder), asc(resources.name)),
    db.select().from(resourceServices).where(eq(resourceServices.businessId, businessId)),
    db
      .select({ n: count() })
      .from(services)
      .where(and(eq(services.businessId, businessId), eq(services.active, true), eq(services.kind, "class"))),
  ]);
  const activeIds = new Set(resourceRows.map((r) => r.id));
  const list = serviceRows
    .map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      durationMinutes: s.durationMinutes,
      pricePkr: s.pricePkr,
      defaultCapacity: s.defaultCapacity,
      bookableOnline: true,
      resourceIds: links.filter((l) => l.serviceId === s.id && activeIds.has(l.resourceId)).map((l) => l.resourceId),
    }))
    .filter((s) => s.resourceIds.length > 0); // hide services nobody can do
  const usedStaff = new Set(list.flatMap((s) => s.resourceIds));
  return {
    services: list,
    resources: resourceRows.filter((r) => usedStaff.has(r.id)),
    hasPhoneOnlyClasses: phoneOnlyClasses[0].n > 0,
  };
}

const tooMany = (minutes: number) =>
  new BookingError("RATE_LIMITED", `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or call us.`);

/** Free times for the public page (rate limited per IP). */
export async function getPublicSlots(
  db: Db,
  input: { businessId: string; items: ItemRequest[]; date: string; ip: string; now?: Date },
) {
  const limit = await hitRateLimit(db, `slots:ip:${input.ip}`, LIMITS.slotLookupsPerIpPer10Min, 600, input.now);
  if (!limit.allowed) throw tooMany(Math.ceil(limit.retryAfterSeconds / 60));
  return getAvailableSlots(db, {
    businessId: input.businessId,
    items: input.items,
    date: input.date,
    mode: "online",
    now: input.now,
  });
}

export interface OnlineBookingInput {
  businessId: string;
  customer: { name: string; phone: string };
  items: ItemRequest[];
  startsAt: Date;
  /** Hidden honeypot field – must be empty. */
  honeypot?: string;
  /** Timing ticket issued when the page loaded. */
  formToken: string;
  turnstileToken?: string;
  ip: string;
  now?: Date;
}

export async function createOnlineBooking(db: Db, input: OnlineBookingInput, deps: { fetchImpl?: typeof fetch } = {}) {
  const now = input.now ?? new Date();
  const botError = () => new BookingError("BOT_CHECK_FAILED", "Sorry, we couldn't accept this booking. Please refresh the page and try again.");

  // 1 + 2: honeypot and timing ticket
  if (input.honeypot && input.honeypot.trim() !== "") throw botError();
  const ticket = checkFormToken(input.formToken, now);
  if (!ticket.ok) {
    if (ticket.reason === "too_fast") throw new BookingError("BOT_CHECK_FAILED", "That was very quick! Please check your details and press Book again.");
    if (ticket.reason === "expired") throw new BookingError("BOT_CHECK_FAILED", "This page has been open for a long time. Please refresh it and try again.");
    throw botError();
  }

  // 3: optional Turnstile
  if (!(await verifyTurnstile(input.turnstileToken, input.ip, deps.fetchImpl))) {
    throw new BookingError("BOT_CHECK_FAILED", "Please complete the “I'm human” check and try again.");
  }

  // 4: rate limits (counted per attempt, even failed ones)
  const byIp = await hitRateLimit(db, `book:ip:${input.ip}`, LIMITS.bookingAttemptsPerIpPerHour, 3600, now);
  if (!byIp.allowed) throw tooMany(Math.ceil(byIp.retryAfterSeconds / 60));
  const phone = normalizePkPhone(input.customer.phone);
  if (!phone.ok) throw new BookingError("INVALID_PHONE", phone.error);
  const byPhone = await hitRateLimit(
    db,
    `book:phone:${input.businessId}:${phone.e164}`,
    LIMITS.bookingAttemptsPerPhonePerDay,
    86_400,
    now,
  );
  if (!byPhone.allowed) throw new BookingError("RATE_LIMITED", "Too many booking attempts for this number today. Please call us.");

  // 5: limit upcoming online bookings per phone number
  const [{ upcoming }] = await db
    .select({ upcoming: count() })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(bookings.businessId, input.businessId),
        eq(customers.phone, phone.e164),
        eq(bookings.source, "online"),
        inArray(bookings.status, ["booked", "confirmed"]),
        gt(bookings.startsAt, now),
      ),
    );
  if (upcoming >= LIMITS.maxUpcomingPerPhone) {
    throw new BookingError(
      "RATE_LIMITED",
      `You already have ${upcoming} upcoming bookings with us. Please call us to book more.`,
    );
  }

  // All checks passed: book it with the normal engine (online rules apply).
  return createBooking(db, {
    businessId: input.businessId,
    customer: input.customer,
    items: input.items,
    startsAt: input.startsAt,
    source: "online",
    now,
  });
}
