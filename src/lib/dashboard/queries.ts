/**
 * Read-only queries for the staff dashboard. Every function takes the
 * logged-in business's id and filters by it.
 */
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import {
  bookingItems,
  bookings,
  classSessions,
  customers,
  resourceServices,
  resources,
  services,
} from "@/lib/db/schema";
import { listClassSessions, type ClassSessionSummary } from "@/lib/booking/classes";
import type { BookingStatus } from "@/lib/booking/bookings";
import { normalizePkPhone } from "@/lib/phone";
import { addDays, startOfLocalDay, toLocalParts, type LocalDate } from "@/lib/time";

export { REPEAT_NO_SHOW_THRESHOLD } from "@/lib/format";

type BusinessRef = { id: string; timezone: string };

export interface AgendaItem {
  serviceName: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
}

export interface AgendaBooking {
  id: string;
  status: BookingStatus;
  source: "online" | "phone" | "walk_in";
  startsAt: Date;
  endsAt: Date;
  needsAttention: string | null;
  customer: { id: string; name: string; phone: string | null; optedOut: boolean; noShows: number };
  items: AgendaItem[];
}

/** Number of no-shows per customer id. */
export async function noShowCounts(db: DbOrTx, businessId: string, customerIds: string[]) {
  const map = new Map<string, number>();
  if (customerIds.length === 0) return map;
  const rows = await db
    .select({ customerId: bookings.customerId, n: count() })
    .from(bookings)
    .where(
      and(
        eq(bookings.businessId, businessId),
        eq(bookings.status, "no_show"),
        inArray(bookings.customerId, [...new Set(customerIds)]),
      ),
    )
    .groupBy(bookings.customerId);
  for (const r of rows) map.set(r.customerId, r.n);
  return map;
}

/**
 * Appointment bookings in [from, to). Class seats are NOT listed one by one
 * (a class can have 20 people); classes are returned separately as sessions.
 */
async function appointmentsBetween(
  db: DbOrTx,
  businessId: string,
  from: Date,
  to: Date,
  opts: { includeCancelled: boolean; resourceId?: string },
): Promise<AgendaBooking[]> {
  const conditions = [
    eq(bookings.businessId, businessId),
    gte(bookings.startsAt, from),
    lt(bookings.startsAt, to),
    // only bookings that are NOT class seats
    sql`NOT EXISTS (SELECT 1 FROM ${bookingItems} bi WHERE bi.booking_id = ${bookings.id} AND bi.class_session_id IS NOT NULL)`,
  ];
  if (!opts.includeCancelled) conditions.push(sql`${bookings.status} <> 'cancelled'`);
  if (opts.resourceId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${bookingItems} bi WHERE bi.booking_id = ${bookings.id} AND bi.resource_id = ${opts.resourceId})`,
    );
  }

  const rows = await db
    .select({ booking: bookings, customer: customers })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(...conditions))
    .orderBy(asc(bookings.startsAt));
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.booking.id);
  const items = await db
    .select({
      bookingId: bookingItems.bookingId,
      serviceName: services.name,
      resourceName: resources.name,
      startsAt: bookingItems.startsAt,
      endsAt: bookingItems.endsAt,
    })
    .from(bookingItems)
    .innerJoin(services, eq(services.id, bookingItems.serviceId))
    .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
    .where(inArray(bookingItems.bookingId, ids))
    .orderBy(asc(bookingItems.startsAt));
  const noShows = await noShowCounts(db, businessId, rows.map((r) => r.customer.id));

  return rows.map(({ booking, customer }) => ({
    id: booking.id,
    status: booking.status,
    source: booking.source,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    needsAttention: booking.needsAttention,
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      optedOut: customer.optedOutAt !== null,
      noShows: noShows.get(customer.id) ?? 0,
    },
    items: items
      .filter((i) => i.bookingId === booking.id)
      .map(({ serviceName, resourceName, startsAt, endsAt }) => ({ serviceName, resourceName, startsAt, endsAt })),
  }));
}

export interface DayAgenda {
  date: LocalDate;
  appointments: AgendaBooking[];
  classes: ClassSessionSummary[];
}

/** One local day: appointments + class sessions. */
export async function getDayAgenda(
  db: DbOrTx,
  business: BusinessRef,
  date: LocalDate,
  opts: { includeCancelled?: boolean; resourceId?: string } = {},
): Promise<DayAgenda> {
  const from = startOfLocalDay(date, business.timezone);
  const to = startOfLocalDay(addDays(date, 1), business.timezone);
  const [appointments, classes] = await Promise.all([
    appointmentsBetween(db, business.id, from, to, {
      includeCancelled: opts.includeCancelled ?? true,
      resourceId: opts.resourceId,
    }),
    listClassSessions(db, business.id, from, to),
  ]);
  return { date, appointments, classes };
}

/** Seven days starting at `startDate`, grouped by local date. */
export async function getWeekAgenda(
  db: DbOrTx,
  business: BusinessRef,
  startDate: LocalDate,
  opts: { resourceId?: string } = {},
): Promise<DayAgenda[]> {
  const from = startOfLocalDay(startDate, business.timezone);
  const to = startOfLocalDay(addDays(startDate, 7), business.timezone);
  const [appointments, classes] = await Promise.all([
    appointmentsBetween(db, business.id, from, to, { includeCancelled: false, resourceId: opts.resourceId }),
    listClassSessions(db, business.id, from, to),
  ]);
  const days: DayAgenda[] = Array.from({ length: 7 }, (_, i) => ({
    date: addDays(startDate, i),
    appointments: [],
    classes: [],
  }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const a of appointments) byDate.get(toLocalParts(a.startsAt, business.timezone).date)?.appointments.push(a);
  for (const c of classes) byDate.get(toLocalParts(c.startsAt, business.timezone).date)?.classes.push(c);
  return days;
}

/** Full details of one booking (for the booking page). */
export async function getBookingDetail(db: DbOrTx, businessId: string, bookingId: string) {
  const [row] = await db
    .select({ booking: bookings, customer: customers })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(eq(bookings.businessId, businessId), eq(bookings.id, bookingId)));
  if (!row) return null;

  const items = await db
    .select({
      id: bookingItems.id,
      serviceId: bookingItems.serviceId,
      serviceName: services.name,
      resourceId: bookingItems.resourceId,
      resourceName: resources.name,
      classSessionId: bookingItems.classSessionId,
      startsAt: bookingItems.startsAt,
      endsAt: bookingItems.endsAt,
    })
    .from(bookingItems)
    .innerJoin(services, eq(services.id, bookingItems.serviceId))
    .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
    .where(eq(bookingItems.bookingId, bookingId))
    .orderBy(asc(bookingItems.startsAt));
  const noShows = (await noShowCounts(db, businessId, [row.customer.id])).get(row.customer.id) ?? 0;
  return { ...row, items, noShows };
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string | null;
  optedOut: boolean;
  totalBookings: number;
  noShows: number;
  lastVisit: Date | null;
}

/**
 * Search by phone (any format, even partial like "0300 12") or by name.
 * With an empty query, shows the most recently added customers.
 */
export async function searchCustomers(db: DbOrTx, businessId: string, query: string): Promise<CustomerSummary[]> {
  const q = query.trim();
  const conditions = [eq(customers.businessId, businessId), isNull(customers.deletedAt)];

  if (q) {
    const digits = q.replace(/\D/g, "");
    // Escape % and _ so they're searched as normal characters, not wildcards.
    const escaped = q.replace(/[%_\\]/g, (ch) => `\\${ch}`);
    const matchers = [ilike(customers.name, `%${escaped}%`)];
    if (digits.length >= 3) {
      // Compare without country code / leading zero: "0300 12" -> "30012"
      const core = digits.replace(/^(0092|92|0)/, "");
      matchers.push(ilike(customers.phone, `%${core}%`));
    }
    conditions.push(or(...matchers)!);
  }

  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      optedOutAt: customers.optedOutAt,
      totalBookings: sql<number>`count(${bookings.id})::int`,
      noShows: sql<number>`count(*) filter (where ${bookings.status} = 'no_show')::int`,
      lastVisit: sql<Date | null>`max(${bookings.startsAt}) filter (where ${bookings.status} in ('arrived','completed'))`,
    })
    .from(customers)
    .leftJoin(bookings, eq(bookings.customerId, customers.id))
    .where(and(...conditions))
    .groupBy(customers.id)
    .orderBy(q ? asc(customers.name) : desc(customers.createdAt))
    .limit(30);

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    optedOut: r.optedOutAt !== null,
    totalBookings: r.totalBookings,
    noShows: r.noShows,
    lastVisit: r.lastVisit ? new Date(r.lastVisit) : null,
  }));
}

/** Exact lookup used by the "new booking" form after the phone is typed. */
export async function findCustomerByPhone(db: DbOrTx, businessId: string, phoneInput: string) {
  const phone = normalizePkPhone(phoneInput);
  if (!phone.ok) return null;
  const [c] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.businessId, businessId), eq(customers.phone, phone.e164)));
  if (!c) return null;
  const noShows = (await noShowCounts(db, businessId, [c.id])).get(c.id) ?? 0;
  return { id: c.id, name: c.name, phone: c.phone, optedOut: c.optedOutAt !== null, noShows };
}

/** A customer's profile + their whole booking history (newest first). */
export async function getCustomerProfile(db: DbOrTx, businessId: string, customerId: string) {
  const [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.businessId, businessId), eq(customers.id, customerId)));
  if (!customer) return null;

  const history = await db
    .select({
      id: bookings.id,
      status: bookings.status,
      startsAt: bookings.startsAt,
      source: bookings.source,
      services: sql<string>`string_agg(${services.name}, ' + ' ORDER BY ${bookingItems.startsAt})`,
      staff: sql<string>`string_agg(DISTINCT ${resources.name}, ', ')`,
    })
    .from(bookings)
    .innerJoin(bookingItems, eq(bookingItems.bookingId, bookings.id))
    .innerJoin(services, eq(services.id, bookingItems.serviceId))
    .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
    .where(and(eq(bookings.businessId, businessId), eq(bookings.customerId, customerId)))
    .groupBy(bookings.id)
    .orderBy(desc(bookings.startsAt))
    .limit(200);

  const stats = { total: history.length, completed: 0, noShows: 0, cancelled: 0, upcoming: 0 };
  const now = new Date();
  for (const b of history) {
    if (b.status === "completed" || b.status === "arrived") stats.completed++;
    if (b.status === "no_show") stats.noShows++;
    if (b.status === "cancelled") stats.cancelled++;
    if (b.startsAt > now && (b.status === "booked" || b.status === "confirmed")) stats.upcoming++;
  }
  return { customer, history, stats };
}

// ---------------------------------------------------------------------------
// Services and staff (for forms and filters)
// ---------------------------------------------------------------------------

export async function getCatalog(db: DbOrTx, businessId: string) {
  const [serviceRows, resourceRows, links] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.businessId, businessId), eq(services.active, true)))
      .orderBy(asc(services.sortOrder), asc(services.name)),
    db
      .select()
      .from(resources)
      .where(and(eq(resources.businessId, businessId), eq(resources.active, true)))
      .orderBy(asc(resources.sortOrder), asc(resources.name)),
    db.select().from(resourceServices).where(eq(resourceServices.businessId, businessId)),
  ]);
  return {
    services: serviceRows.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      durationMinutes: s.durationMinutes,
      pricePkr: s.pricePkr,
      defaultCapacity: s.defaultCapacity,
      bookableOnline: s.bookableOnline,
      resourceIds: links.filter((l) => l.serviceId === s.id).map((l) => l.resourceId),
    })),
    resources: resourceRows.map((r) => ({ id: r.id, name: r.name, title: r.title })),
  };
}
export type Catalog = Awaited<ReturnType<typeof getCatalog>>;

/** People booked into one class session (for the class page). */
export async function getClassRoster(db: DbOrTx, businessId: string, classSessionId: string) {
  const [session] = await db
    .select({
      session: classSessions,
      serviceName: services.name,
      trainerName: resources.name,
    })
    .from(classSessions)
    .innerJoin(services, eq(services.id, classSessions.serviceId))
    .innerJoin(resources, eq(resources.id, classSessions.resourceId))
    .where(and(eq(classSessions.businessId, businessId), eq(classSessions.id, classSessionId)));
  if (!session) return null;

  const people = await db
    .select({
      bookingId: bookings.id,
      status: bookings.status,
      customerId: customers.id,
      name: customers.name,
      phone: customers.phone,
      active: bookingItems.active,
    })
    .from(bookingItems)
    .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(eq(bookingItems.classSessionId, classSessionId))
    .orderBy(asc(customers.name));
  const noShows = await noShowCounts(db, businessId, people.map((p) => p.customerId));
  const active = people.filter((p) => p.active);

  return {
    ...session,
    seatsTaken: active.length,
    isFull: active.length >= session.session.capacity,
    people: people.map((p) => ({ ...p, noShows: noShows.get(p.customerId) ?? 0 })),
  };
}

// ---------------------------------------------------------------------------
// Needs attention
// ---------------------------------------------------------------------------

/**
 * Upcoming bookings with a warning: active ones that no longer fit (call the
 * customer to reschedule), and class seats cancelled because the class was
 * cancelled (tell the customer).
 */
export async function listNeedsAttention(db: DbOrTx, businessId: string, now = new Date()) {
  return db
    .select({
      id: bookings.id,
      status: bookings.status,
      startsAt: bookings.startsAt,
      needsAttention: bookings.needsAttention,
      customerId: customers.id,
      customerName: customers.name,
      customerPhone: customers.phone,
    })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(bookings.businessId, businessId),
        sql`${bookings.needsAttention} IS NOT NULL`,
        gte(bookings.endsAt, now),
      ),
    )
    .orderBy(asc(bookings.startsAt))
    .limit(200);
}

export async function countNeedsAttention(db: DbOrTx, businessId: string, now = new Date()) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(bookings)
    .where(and(eq(bookings.businessId, businessId), sql`${bookings.needsAttention} IS NOT NULL`, gte(bookings.endsAt, now)));
  return n;
}
