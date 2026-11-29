/**
 * REPORTS – the numbers that show a business owner the product is working.
 *
 * Every booking whose start time falls in the chosen period counts, and the
 * definitions below are shown on the Reports page too, so the numbers can be
 * trusted:
 *   Bookings           all bookings, including cancelled ones
 *   Confirmation rate  confirmed ÷ bookings (walk-ins excluded – they can't "confirm")
 *   Cancellation rate  cancelled ÷ bookings
 *   No-show rate       no-shows ÷ visits that were due (arrived + completed + no-show)
 *   Slots recovered    bookings that took a slot someone else had cancelled,
 *                      shown against the number of slots cancelled in advance,
 *                      plus the estimated value (sum of service prices)
 *
 * Each figure is also given for the previous period of the same length, so the
 * page can show "No-shows: 7% (was 12%)".
 */
import { and, eq, gte, lt } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { bookingItems, bookings, messageLog, resources, services } from "@/lib/db/schema";
import { addDays, localToday, startOfLocalDay, toLocalParts, weekdayOf, type LocalDate } from "@/lib/time";

export type RangePreset = "7d" | "30d" | "90d" | "month" | "last-month";
export const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "month", label: "This month" },
  { key: "last-month", label: "Last month" },
];

/** First and last local date (inclusive) of a preset, ending today. */
export function rangeFor(preset: RangePreset, tz: string, now = new Date()): { from: LocalDate; to: LocalDate } {
  const today = localToday(tz, now);
  const firstOfMonth = `${today.slice(0, 8)}01`;
  switch (preset) {
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "90d":
      return { from: addDays(today, -89), to: today };
    case "month":
      return { from: firstOfMonth, to: today };
    case "last-month": {
      const lastDayPrev = addDays(firstOfMonth, -1);
      return { from: `${lastDayPrev.slice(0, 8)}01`, to: lastDayPrev };
    }
    default:
      return { from: addDays(today, -29), to: today };
  }
}

const daysBetween = (from: LocalDate, to: LocalDate) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null);

export interface PeriodTotals {
  bookings: number;
  cancelled: number;
  cancelledInAdvance: number;
  confirmable: number;
  confirmed: number;
  visitsDue: number;
  noShows: number;
  attended: number;
  unmarked: number;
  recovered: number;
  recoveredValuePkr: number;
  messagesSent: number;
  confirmationRate: number | null;
  cancellationRate: number | null;
  noShowRate: number | null;
}

export interface Bucket {
  /** First local date of the bucket */
  date: LocalDate;
  label: string;
  bookings: number; // not cancelled
  cancelled: number;
  noShows: number;
}

async function loadPeriod(db: DbOrTx, businessId: string, tz: string, from: LocalDate, to: LocalDate, now: Date) {
  const start = startOfLocalDay(from, tz);
  const end = startOfLocalDay(addDays(to, 1), tz);

  const rows = await db
    .select({
      id: bookings.id,
      status: bookings.status,
      source: bookings.source,
      startsAt: bookings.startsAt,
      confirmedAt: bookings.confirmedAt,
      cancelledAt: bookings.cancelledAt,
      recoveredFrom: bookings.recoveredFromBookingId,
    })
    .from(bookings)
    .where(and(eq(bookings.businessId, businessId), gte(bookings.startsAt, start), lt(bookings.startsAt, end)));

  const items = rows.length
    ? await db
        .select({ bookingId: bookingItems.bookingId, resourceId: bookingItems.resourceId, resourceName: resources.name, price: services.pricePkr })
        .from(bookingItems)
        .innerJoin(services, eq(services.id, bookingItems.serviceId))
        .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
        .where(and(eq(bookingItems.businessId, businessId), gte(bookingItems.startsAt, start), lt(bookingItems.startsAt, end)))
    : [];

  const sent = await db
    .select({ id: messageLog.id })
    .from(messageLog)
    .where(and(eq(messageLog.businessId, businessId), eq(messageLog.status, "sent"), gte(messageLog.createdAt, start), lt(messageLog.createdAt, end)));

  const ids = new Set(rows.map((r) => r.id));
  const ownItems = items.filter((i) => ids.has(i.bookingId));
  const priceOf = new Map<string, number>();
  for (const i of ownItems) priceOf.set(i.bookingId, (priceOf.get(i.bookingId) ?? 0) + (i.price ?? 0));

  const t: PeriodTotals = {
    bookings: rows.length,
    cancelled: 0,
    cancelledInAdvance: 0,
    confirmable: 0,
    confirmed: 0,
    visitsDue: 0,
    noShows: 0,
    attended: 0,
    unmarked: 0,
    recovered: 0,
    recoveredValuePkr: 0,
    messagesSent: sent.length,
    confirmationRate: null,
    cancellationRate: null,
    noShowRate: null,
  };
  for (const r of rows) {
    if (r.status === "cancelled") {
      t.cancelled++;
      if (r.cancelledAt && r.cancelledAt < r.startsAt) t.cancelledInAdvance++;
    }
    if (r.source !== "walk_in") {
      t.confirmable++;
      if (r.confirmedAt) t.confirmed++;
    }
    if (r.status === "no_show") t.noShows++;
    if (r.status === "arrived" || r.status === "completed") t.attended++;
    if ((r.status === "booked" || r.status === "confirmed") && r.startsAt < now) t.unmarked++;
    if (r.recoveredFrom && r.status !== "cancelled") {
      t.recovered++;
      t.recoveredValuePkr += priceOf.get(r.id) ?? 0;
    }
  }
  t.visitsDue = t.attended + t.noShows;
  t.confirmationRate = rate(t.confirmed, t.confirmable);
  t.cancellationRate = rate(t.cancelled, t.bookings);
  t.noShowRate = rate(t.noShows, t.visitsDue);
  return { totals: t, rows, items: ownItems };
}

export async function getReport(db: DbOrTx, business: { id: string; timezone: string }, from: LocalDate, to: LocalDate, now = new Date()) {
  const tz = business.timezone;
  const length = daysBetween(from, to);
  const current = await loadPeriod(db, business.id, tz, from, to, now);
  const previous = await loadPeriod(db, business.id, tz, addDays(from, -length), addDays(from, -1), now);

  // Chart buckets: one per day up to a month, one per week (Mon–Sun) beyond.
  const weekly = length > 31;
  const bucketStart = (d: LocalDate) => (weekly ? addDays(d, -((weekdayOf(d) + 6) % 7)) : d);
  const buckets = new Map<LocalDate, Bucket>();
  for (let d = bucketStart(from); d <= to; d = addDays(d, weekly ? 7 : 1)) {
    buckets.set(d, { date: d, label: d, bookings: 0, cancelled: 0, noShows: 0 });
  }
  for (const r of current.rows) {
    const b = buckets.get(bucketStart(toLocalParts(r.startsAt, tz).date));
    if (!b) continue;
    if (r.status === "cancelled") b.cancelled++;
    else b.bookings++;
    if (r.status === "no_show") b.noShows++;
  }

  // Where bookings come from
  const bySource = { online: 0, phone: 0, walk_in: 0 };
  for (const r of current.rows) bySource[r.source]++;

  // Per staff member (a multi-service booking counts once per person involved)
  const staff = new Map<string, { name: string; bookings: number; noShows: number; visitsDue: number }>();
  const statusById = new Map(current.rows.map((r) => [r.id, r.status]));
  const seen = new Set<string>();
  for (const i of current.items) {
    const key = `${i.resourceId}:${i.bookingId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const s = staff.get(i.resourceId) ?? { name: i.resourceName, bookings: 0, noShows: 0, visitsDue: 0 };
    const status = statusById.get(i.bookingId);
    if (status !== "cancelled") s.bookings++;
    if (status === "no_show") s.noShows++;
    if (status === "no_show" || status === "arrived" || status === "completed") s.visitsDue++;
    staff.set(i.resourceId, s);
  }

  return {
    from,
    to,
    days: length,
    weekly,
    totals: current.totals,
    previous: previous.totals,
    buckets: [...buckets.values()],
    bySource,
    byStaff: [...staff.values()].sort((a, b) => b.bookings - a.bookings),
  };
}
export type Report = Awaited<ReturnType<typeof getReport>>;
