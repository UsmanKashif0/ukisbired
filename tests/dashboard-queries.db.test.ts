/** The dashboard's read queries: day agenda, no-show counts, customer search, isolation. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bookClassSeat, cancelBooking, createBooking, updateBookingStatus } from "@/lib/booking";
import { classSessions, resourceServices, resources, services, workingHours } from "@/lib/db/schema";
import {
  findCustomerByPhone,
  getCustomerProfile,
  getDayAgenda,
  searchCustomers,
} from "@/lib/dashboard/queries";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z"); // Tue 08:00 PKT
const DAY = "2026-12-01";
const pkt = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(DAY, h * 60 + m);
};

let biz: Awaited<ReturnType<typeof makeBusiness>>;
let trainer: { id: string };
let pt: { id: string };
let session: { id: string };

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("gym");
  [trainer] = await testDb.insert(resources).values({ businessId: biz.id, name: "Coach" }).returning();
  await testDb.insert(workingHours).values({ businessId: biz.id, resourceId: trainer.id, weekday: 2, startMinute: 420, endMinute: 1320 });
  [pt] = await testDb.insert(services).values({ businessId: biz.id, name: "PT", durationMinutes: 60 }).returning();
  await testDb.insert(resourceServices).values({ businessId: biz.id, resourceId: trainer.id, serviceId: pt.id });
  const [yoga] = await testDb
    .insert(services)
    .values({ businessId: biz.id, name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 10, bookableOnline: false })
    .returning();
  [session] = await testDb
    .insert(classSessions)
    .values({ businessId: biz.id, serviceId: yoga.id, resourceId: trainer.id, startsAt: pkt("18:00"), endsAt: pkt("19:00"), capacity: 10 })
    .returning();
});

const bookPt = (at: string, phone: string, name = "Member") =>
  createBooking(testDb, {
    businessId: biz.id,
    customer: { name, phone },
    items: [{ serviceId: pt.id }],
    startsAt: pkt(at),
    source: "phone",
    now: NOW,
  });

describe("getDayAgenda", () => {
  it("lists appointments in time order and classes separately (seats are not listed one by one)", async () => {
    await bookPt("11:00", "0300-1000002", "Second");
    await bookPt("09:00", "0300-1000001", "First");
    for (const p of ["0300-2000001", "0300-2000002", "0300-2000003"]) {
      await bookClassSeat(testDb, { businessId: biz.id, classSessionId: session.id, customer: { name: "Yogi", phone: p }, source: "phone", now: NOW });
    }
    const agenda = await getDayAgenda(testDb, biz, DAY);
    expect(agenda.appointments.map((a) => a.customer.name)).toEqual(["First", "Second"]);
    expect(agenda.appointments[0].items[0]).toMatchObject({ serviceName: "PT", resourceName: "Coach" });
    expect(agenda.classes).toHaveLength(1);
    expect(agenda.classes[0]).toMatchObject({ seatsTaken: 3, seatsLeft: 7, isFull: false });
  });

  it("shows how many no-shows each customer has", async () => {
    const later = new Date("2026-12-01T10:00:00Z");
    const a = await bookPt("09:00", "0300-1000001");
    await updateBookingStatus(testDb, { businessId: biz.id, bookingId: a.booking.id, status: "no_show", now: later });
    const b = await bookPt("10:00", "0300-1000001");
    await updateBookingStatus(testDb, { businessId: biz.id, bookingId: b.booking.id, status: "no_show", now: later });
    await bookPt("12:00", "0300-1000001");
    const agenda = await getDayAgenda(testDb, biz, DAY);
    expect(agenda.appointments.every((x) => x.customer.noShows === 2)).toBe(true);
  });

  it("can hide cancelled bookings", async () => {
    const { booking } = await bookPt("09:00", "0300-1000001");
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "staff", now: NOW });
    expect((await getDayAgenda(testDb, biz, DAY)).appointments).toHaveLength(1);
    expect((await getDayAgenda(testDb, biz, DAY, { includeCancelled: false })).appointments).toHaveLength(0);
  });

  it("never shows another business's bookings", async () => {
    await bookPt("09:00", "0300-1000001");
    const other = await makeBusiness("clinic");
    expect((await getDayAgenda(testDb, other, DAY)).appointments).toHaveLength(0);
  });
});

describe("customer search", () => {
  beforeEach(async () => {
    await bookPt("09:00", "0300-1234567", "Ayesha Malik");
    await bookPt("10:00", "0321-7654321", "Bilal Ahmed");
  });

  it.each([["0300 123"], ["+92300123"], ["03001234567"], ["1234567"], ["ayesha"], ["MALIK"]])("finds Ayesha with %s", async (q) => {
    const results = await searchCustomers(testDb, biz.id, q);
    expect(results.map((r) => r.name)).toEqual(["Ayesha Malik"]);
  });

  it("returns recent customers for an empty search, with booking counts", async () => {
    const results = await searchCustomers(testDb, biz.id, "");
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.totalBookings === 1)).toBe(true);
  });

  it("doesn't leak customers from other businesses", async () => {
    const other = await makeBusiness("salon");
    expect(await searchCustomers(testDb, other.id, "Ayesha")).toEqual([]);
    expect(await findCustomerByPhone(testDb, other.id, "0300-1234567")).toBeNull();
  });

  it("treats % and _ in the search as normal characters", async () => {
    expect(await searchCustomers(testDb, biz.id, "%")).toEqual([]);
  });

  it("finds an exact customer by phone in any format", async () => {
    expect((await findCustomerByPhone(testDb, biz.id, "+92 300 1234567"))?.name).toBe("Ayesha Malik");
    expect(await findCustomerByPhone(testDb, biz.id, "not a phone")).toBeNull();
  });
});

describe("customer profile", () => {
  it("shows the full history and stats", async () => {
    const later = new Date("2026-12-01T10:00:00Z");
    const a = await bookPt("09:00", "0300-1234567");
    await updateBookingStatus(testDb, { businessId: biz.id, bookingId: a.booking.id, status: "completed", now: later });
    const b = await bookPt("10:00", "0300-1234567");
    await updateBookingStatus(testDb, { businessId: biz.id, bookingId: b.booking.id, status: "no_show", now: later });
    const c = await bookPt("12:00", "0300-1234567");
    await cancelBooking(testDb, { businessId: biz.id, bookingId: c.booking.id, by: "customer", now: NOW });

    const profile = await getCustomerProfile(testDb, biz.id, a.customer.id);
    expect(profile?.history.map((h) => h.status)).toEqual(["cancelled", "no_show", "completed"]); // newest first
    expect(profile?.stats).toMatchObject({ total: 3, completed: 1, noShows: 1, cancelled: 1 });
    expect(profile?.history[0].services).toBe("PT");

    const other = await makeBusiness("salon");
    expect(await getCustomerProfile(testDb, other.id, a.customer.id)).toBeNull();
  });

  it("deleted (anonymised) customers don't appear in search", async () => {
    const { customer } = await bookPt("09:00", "0300-1234567", "Ayesha Malik");
    const { customers } = await import("@/lib/db/schema");
    await testDb.update(customers).set({ deletedAt: NOW, phone: null, name: "Deleted customer" }).where(eq(customers.id, customer.id));
    expect(await searchCustomers(testDb, biz.id, "")).toHaveLength(0);
  });
});
