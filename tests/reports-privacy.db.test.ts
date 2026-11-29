/**
 * Reports (the selling-point numbers), deleting a customer's data, and
 * opting out via a WhatsApp "STOP" reply.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelBooking, createBooking, getAvailableSlots, updateBookingStatus } from "@/lib/booking";
import { DELETED_NAME, deleteCustomerData } from "@/lib/customers/delete-data";
import { searchCustomers } from "@/lib/dashboard/queries";
import { bookings, customers, messageLog, scheduledMessages } from "@/lib/db/schema";
import { prepareClickToSend } from "@/lib/messaging/click-to-send";
import { handleWhatsAppWebhook } from "@/lib/messaging/inbound";
import { getReport, rangeFor } from "@/lib/reports/report";
import { createActionToken, findBookingByToken } from "@/lib/security/action-tokens";
import { SettingsError } from "@/lib/settings/errors";
import { createService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours } from "@/lib/settings/staff";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};
const BOOKED_ON = pkt("2026-12-01", "08:00"); // when the bookings were made
const NOW = pkt("2026-12-10", "17:00"); // when the report is viewed

let biz: Awaited<ReturnType<typeof makeBusiness>>;
let doctor: { id: string };
let consult: { id: string };

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  doctor = await createResource(testDb, biz.id, { name: "Dr. Sana" });
  consult = await createService(testDb, biz.id, { name: "Consultation", kind: "appointment", durationMinutes: 30, pricePkr: 2000, bookableOnline: true, active: true });
  await setResourceServices(testDb, biz.id, doctor.id, [consult.id]);
  await setWorkingHours(testDb, biz.id, doctor.id, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" })));
});

const book = (date: string, hhmm: string, opts: { phone?: string; source?: "online" | "phone" | "walk_in"; now?: Date } = {}) =>
  createBooking(testDb, {
    businessId: biz.id,
    customer: { name: "Customer " + (opts.phone ?? "A"), phone: opts.phone ?? "0300-1000001" },
    items: [{ serviceId: consult.id, resourceId: doctor.id }],
    startsAt: pkt(date, hhmm),
    source: opts.source ?? "phone",
    now: opts.now ?? BOOKED_ON,
  });
const setStatus = (bookingId: string, status: "confirmed" | "completed" | "no_show", now: Date) =>
  updateBookingStatus(testDb, { businessId: biz.id, bookingId, status, now });

// ===========================================================================
describe("report numbers", () => {
  beforeEach(async () => {
    const after = (date: string, hhmm: string) => pkt(date, hhmm);
    // Wed 2 Dec
    const b1 = await book("2026-12-02", "10:00", { phone: "0300-1000001" }); // confirmed, then completed
    await setStatus(b1.booking.id, "confirmed", BOOKED_ON);
    await setStatus(b1.booking.id, "completed", after("2026-12-02", "10:40"));
    const b2 = await book("2026-12-02", "11:00", { phone: "0300-1000002" }); // no-show
    await setStatus(b2.booking.id, "no_show", after("2026-12-02", "11:30"));
    const b3 = await book("2026-12-02", "12:00", { phone: "0300-1000003", source: "online" }); // cancelled in advance…
    await cancelBooking(testDb, { businessId: biz.id, bookingId: b3.booking.id, by: "customer", now: BOOKED_ON });
    const b4 = await book("2026-12-02", "12:00", { phone: "0300-1000004", now: new Date(BOOKED_ON.getTime() + 60_000) }); // …slot recovered
    await setStatus(b4.booking.id, "completed", after("2026-12-02", "12:40"));
    const b5 = await book("2026-12-02", "13:00", { phone: "0300-1000005", source: "walk_in", now: after("2026-12-02", "13:05") });
    await setStatus(b5.booking.id, "completed", after("2026-12-02", "13:40"));
    await book("2026-12-02", "14:00", { phone: "0300-1000006" }); // never marked by staff
    // Sat 5 Dec: cancelled by staff after it started (not "in advance")
    const b7 = await book("2026-12-05", "10:00", { phone: "0300-1000007" });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: b7.booking.id, by: "staff", now: after("2026-12-05", "10:20") });
  });

  it("calculates every rate the way the page explains it", async () => {
    const r = await getReport(testDb, biz, "2026-12-01", "2026-12-10", NOW);
    expect(r.totals).toMatchObject({
      bookings: 7,
      cancelled: 2,
      cancelledInAdvance: 1,
      confirmable: 6, // walk-ins excluded
      confirmed: 1,
      attended: 3,
      noShows: 1,
      visitsDue: 4,
      unmarked: 1,
      recovered: 1,
      recoveredValuePkr: 2000,
    });
    expect(r.totals.confirmationRate).toBeCloseTo(1 / 6);
    expect(r.totals.cancellationRate).toBeCloseTo(2 / 7);
    expect(r.totals.noShowRate).toBeCloseTo(0.25);
    expect(r.bySource).toEqual({ online: 1, phone: 5, walk_in: 1 });
    expect(r.byStaff).toEqual([{ name: "Dr. Sana", bookings: 5, noShows: 1, visitsDue: 4 }]);
  });

  it("gives one bar per day (and per week for long ranges)", async () => {
    const r = await getReport(testDb, biz, "2026-12-01", "2026-12-10", NOW);
    expect(r.weekly).toBe(false);
    expect(r.buckets).toHaveLength(10);
    expect(r.buckets.find((b) => b.date === "2026-12-02")).toMatchObject({ bookings: 5, cancelled: 1, noShows: 1 });
    expect(r.buckets.find((b) => b.date === "2026-12-05")).toMatchObject({ bookings: 0, cancelled: 1 });

    const long = await getReport(testDb, biz, "2026-09-12", "2026-12-10", NOW);
    expect(long.weekly).toBe(true);
    expect(long.buckets.every((b, i, all) => i === 0 || Date.parse(b.date) - Date.parse(all[i - 1].date) === 7 * 86_400_000)).toBe(true);
    expect(long.buckets.reduce((n, b) => n + b.bookings + b.cancelled, 0)).toBe(7);
  });

  it("compares with the previous period of the same length", async () => {
    const r = await getReport(testDb, biz, "2026-12-01", "2026-12-10", NOW);
    expect(r.previous.bookings).toBe(0);
    expect(r.previous.noShowRate).toBeNull(); // nothing to compare – shown as "–"
    const next = await getReport(testDb, biz, "2026-12-11", "2026-12-20", NOW);
    expect(next.previous.bookings).toBe(7);
  });

  it("only ever counts this business's data", async () => {
    const other = await makeBusiness("salon");
    const empty = await getReport(testDb, other, "2026-12-01", "2026-12-10", NOW);
    expect(empty.totals.bookings).toBe(0);
    expect(empty.totals.confirmationRate).toBeNull();
  });

  it("works out preset date ranges in Karachi time", () => {
    const now = new Date("2026-11-30T20:00:00Z"); // already 1 Dec in Karachi
    expect(rangeFor("7d", "Asia/Karachi", now)).toEqual({ from: "2026-11-25", to: "2026-12-01" });
    expect(rangeFor("month", "Asia/Karachi", now)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(rangeFor("last-month", "Asia/Karachi", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(rangeFor("30d", "Asia/Karachi", now)).toEqual({ from: "2026-11-02", to: "2026-12-01" });
  });
});

// ===========================================================================
describe("deleting a customer's data", () => {
  it("erases personal data, cancels upcoming bookings, kills links – and keeps anonymous numbers", async () => {
    const past = await book("2026-12-02", "10:00");
    await setStatus(past.booking.id, "completed", pkt("2026-12-02", "10:40"));
    const upcoming = await book("2026-12-15", "10:00");
    const token = await createActionToken(testDb, upcoming.booking);
    const [pending] = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, upcoming.booking.id));
    await prepareClickToSend(testDb, biz.id, pending.id, "https://app.test", BOOKED_ON); // creates a message log row

    const result = await deleteCustomerData(testDb, biz.id, past.customer.id, NOW);
    expect(result).toEqual({ cancelledBookings: 1 });

    const [c] = await testDb.select().from(customers).where(eq(customers.id, past.customer.id));
    expect(c).toMatchObject({ name: DELETED_NAME, phone: null });
    expect(c.deletedAt).not.toBeNull();
    expect(c.optedOutAt).not.toBeNull();

    const rows = await testDb.select().from(bookings).where(eq(bookings.customerId, past.customer.id));
    expect(rows.find((b) => b.id === past.booking.id)?.status).toBe("completed"); // history kept
    expect(rows.find((b) => b.id === upcoming.booking.id)?.status).toBe("cancelled");

    // the freed slot is bookable again
    const slots = await getAvailableSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id }], date: "2026-12-15", mode: "staff", now: NOW });
    expect(slots.map((s) => s.startsAt.getTime())).toContain(pkt("2026-12-15", "10:00").getTime());

    expect(await findBookingByToken(testDb, token, NOW)).toBeNull();
    const logs = await testDb.select().from(messageLog).where(eq(messageLog.customerId, past.customer.id));
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((l) => l.body === null && l.toPhone === null)).toBe(true);
    const msgs = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, upcoming.booking.id));
    expect(msgs.every((m) => m.status === "sent" || m.status === "skipped")).toBe(true);

    expect(await searchCustomers(testDb, biz.id, "")).toEqual([]);
    const report = await getReport(testDb, biz, "2026-12-01", "2026-12-10", NOW);
    expect(report.totals.attended).toBe(1); // still counted, anonymously
  });

  it("is safe to run twice and can't touch another business's customer", async () => {
    const { customer } = await book("2026-12-02", "10:00");
    await deleteCustomerData(testDb, biz.id, customer.id, NOW);
    expect(await deleteCustomerData(testDb, biz.id, customer.id, NOW)).toEqual({ cancelledBookings: 0 });
    const other = await makeBusiness("salon");
    await expect(deleteCustomerData(testDb, other.id, customer.id, NOW)).rejects.toBeInstanceOf(SettingsError);
  });

  it("a new booking from the same phone later creates a fresh customer", async () => {
    const first = await book("2026-12-02", "10:00");
    await deleteCustomerData(testDb, biz.id, first.customer.id, NOW);
    const again = await book("2026-12-20", "10:00", { now: NOW });
    expect(again.customer.id).not.toBe(first.customer.id);
    expect(again.customer.phone).toBe("+923001000001");
  });
});

// ===========================================================================
describe("STOP via WhatsApp (automatic mode)", () => {
  const payload = (from: string, text: string) => ({
    entry: [{ changes: [{ value: { messages: [{ from, type: "text", text: { body: text } }] } }] }],
  });

  it("opts the number out at every business and stops unsent messages", async () => {
    const here = await book("2026-12-15", "10:00", { phone: "0300-7777777" });
    const salon = await makeBusiness("salon");
    const [elsewhere] = await testDb.insert(customers).values({ businessId: salon.id, name: "Same person", phone: "+923007777777" }).returning();

    expect(await handleWhatsAppWebhook(testDb, payload("923007777777", "Stop"), NOW)).toEqual({ stops: 1 });
    const rows = await testDb.select().from(customers).where(eq(customers.phone, "+923007777777"));
    expect(rows.map((r) => r.id).sort()).toEqual([here.customer.id, elsewhere.id].sort());
    expect(rows.every((r) => r.optedOutAt !== null)).toBe(true);
    const msgs = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, here.booking.id));
    expect(msgs.every((m) => m.status === "skipped")).toBe(true);
  });

  it("ignores other replies", async () => {
    const { customer } = await book("2026-12-15", "10:00", { phone: "0300-8888888" });
    expect(await handleWhatsAppWebhook(testDb, payload("923008888888", "Thanks, see you!"), NOW)).toEqual({ stops: 0 });
    const [c] = await testDb.select().from(customers).where(eq(customers.id, customer.id));
    expect(c.optedOutAt).toBeNull();
  });
});
