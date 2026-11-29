/**
 * Booking engine tests against a real Postgres database.
 *
 * Fixed clock: "now" = Tue 1 Dec 2026, 08:00 PKT (03:00 UTC).
 * Test clinic: open every day 10:00–14:00 PKT, 15-minute slot grid,
 * 60 minutes minimum notice for online bookings.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BookingError,
  bookClassSeat,
  cancelBooking,
  createBooking,
  getAvailableSlots,
  listClassSessions,
  rescheduleBooking,
  updateBookingStatus,
  type BookingErrorCode,
} from "@/lib/booking";
import {
  bookingItems,
  bookings,
  businesses,
  classSessions,
  customers,
  resourceServices,
  resources,
  scheduledMessages,
  services,
  timeOff,
  workingHours,
} from "@/lib/db/schema";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z"); // Tue 08:00 PKT
const TODAY = "2026-12-01";
const TOMORROW = "2026-12-02";
/** A PKT wall-clock time on a date -> UTC Date */
const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};
const pktTime = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" }).format(d);

const ALI = { name: "Ali Khan", phone: "0300-1111111" };
const SARA = { name: "Sara Ahmed", phone: "0321 2222222" };
const OMAR = { name: "Omar Butt", phone: "+92 333 3333333" };

/** Expect a promise to fail with a BookingError of one of these codes. */
async function expectCode(promise: Promise<unknown>, ...codes: BookingErrorCode[]) {
  const err = await promise.then(
    () => null,
    (e) => e,
  );
  expect(err, `expected BookingError ${codes.join("/")}`).toBeInstanceOf(BookingError);
  expect(codes).toContain((err as BookingError).code);
}

let biz: { id: string };
let drA: { id: string };
let drB: { id: string };
let consult: { id: string }; // 30 min, both doctors
let phoneOnly: { id: string }; // 30 min, not bookable online

async function addResource(name: string, sortOrder: number, from = 600, to = 840) {
  const [r] = await testDb.insert(resources).values({ businessId: biz.id, name, sortOrder }).returning();
  await testDb.insert(workingHours).values(
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      businessId: biz.id,
      resourceId: r.id,
      weekday,
      startMinute: from,
      endMinute: to,
    })),
  );
  return r;
}

async function addService(name: string, durationMinutes: number, who: { id: string }[], extra = {}) {
  const [s] = await testDb
    .insert(services)
    .values({ businessId: biz.id, name, durationMinutes, ...extra })
    .returning();
  await testDb
    .insert(resourceServices)
    .values(who.map((r) => ({ businessId: biz.id, resourceId: r.id, serviceId: s.id })));
  return s;
}

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  await testDb.update(businesses).set({ slotStepMinutes: 15, minNoticeMinutes: 60 }).where(eq(businesses.id, biz.id));
  drA = await addResource("Dr. A", 0);
  drB = await addResource("Dr. B", 1);
  consult = await addService("Consultation", 30, [drA, drB]);
  phoneOnly = await addService("Procedure", 30, [drA], { bookableOnline: false });
});

const book = (opts: {
  at: Date;
  resourceId?: string | null;
  customer?: { name: string; phone: string };
  source?: "online" | "phone" | "walk_in";
  serviceId?: string;
  now?: Date;
}) =>
  createBooking(testDb, {
    businessId: biz.id,
    customer: opts.customer ?? ALI,
    items: [{ serviceId: opts.serviceId ?? consult.id, resourceId: opts.resourceId }],
    startsAt: opts.at,
    source: opts.source ?? "online",
    now: opts.now ?? NOW,
  });

const slotsFor = (date: string, resourceId?: string | null, mode: "online" | "staff" = "online", now = NOW) =>
  getAvailableSlots(testDb, {
    businessId: biz.id,
    items: [{ serviceId: consult.id, resourceId }],
    date,
    mode,
    now,
  }).then((slots) => slots.map((s) => pktTime(s.startsAt)));

// ===========================================================================
describe("available slots", () => {
  it("shows every 15-minute start where a 30-minute visit fits before closing", async () => {
    const slots = await slotsFor(TOMORROW, drA.id);
    expect(slots[0]).toBe("10:00");
    expect(slots.at(-1)).toBe("13:30"); // 13:30–14:00 is the last that fits
    expect(slots).toHaveLength(15);
  });

  it("removes a booked time for that doctor only", async () => {
    await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    expect(await slotsFor(TOMORROW, drA.id)).not.toContain("10:00");
    expect(await slotsFor(TOMORROW, drA.id)).not.toContain("10:15"); // would overlap 10:00–10:30
    expect(await slotsFor(TOMORROW, drA.id)).toContain("10:30");
    expect(await slotsFor(TOMORROW, drB.id)).toContain("10:00");
    expect(await slotsFor(TOMORROW, null)).toContain("10:00"); // "any" -> Dr. B
  });

  it("applies the minimum notice online, but not for staff", async () => {
    const now = pkt(TODAY, "10:20");
    const online = await slotsFor(TODAY, drA.id, "online", now);
    expect(online[0]).toBe("11:30"); // 10:20 + 60 min = 11:20 -> next 15-min slot
    const staff = await slotsFor(TODAY, drA.id, "staff", now);
    expect(staff[0]).toBe("10:00"); // walk-in grace: up to 30 minutes in the past
  });

  it("shows nothing for past days or beyond the booking window", async () => {
    expect(await slotsFor("2026-11-30")).toEqual([]);
    expect(await slotsFor("2027-02-01")).toEqual([]); // more than 30 days ahead
  });

  it("blocks the doctor's time off and whole-business closures", async () => {
    await testDb.insert(timeOff).values({
      businessId: biz.id,
      resourceId: drA.id,
      startsAt: pkt(TOMORROW, "10:00"),
      endsAt: pkt(TOMORROW, "12:00"),
    });
    expect(await slotsFor(TOMORROW, drA.id)).not.toContain("11:30");
    expect((await slotsFor(TOMORROW, drA.id))[0]).toBe("12:00");

    await testDb.insert(timeOff).values({
      businessId: biz.id,
      resourceId: null, // whole clinic closed
      startsAt: pkt("2026-12-03", "00:00"),
      endsAt: pkt("2026-12-04", "00:00"),
    });
    expect(await slotsFor("2026-12-03", null)).toEqual([]);
  });

  it("blocks a trainer's 1-on-1 time while they teach a class", async () => {
    const [cls] = await testDb
      .insert(services)
      .values({ businessId: biz.id, name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 10 })
      .returning();
    await testDb.insert(classSessions).values({
      businessId: biz.id,
      serviceId: cls.id,
      resourceId: drA.id,
      startsAt: pkt(TOMORROW, "11:00"),
      endsAt: pkt(TOMORROW, "12:00"),
      capacity: 10,
    });
    const slots = await slotsFor(TOMORROW, drA.id);
    expect(slots).toContain("10:30");
    expect(slots).not.toContain("10:45");
    expect(slots).not.toContain("11:30");
    expect(slots).toContain("12:00");
  });

  it("hides phone-only services from online customers", async () => {
    await expectCode(
      getAvailableSlots(testDb, {
        businessId: biz.id,
        items: [{ serviceId: phoneOnly.id }],
        date: TOMORROW,
        mode: "online",
        now: NOW,
      }),
      "SERVICE_NOT_AVAILABLE",
    );
  });
});

// ===========================================================================
describe("createBooking", () => {
  it("creates a booking and the customer (phone normalised)", async () => {
    const { booking, items, customer } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    expect(booking.status).toBe("booked");
    expect(booking.source).toBe("online");
    expect(customer.phone).toBe("+923001111111");
    expect(items).toHaveLength(1);
    expect(items[0].resourceId).toBe(drA.id);
    expect(pktTime(items[0].endsAt)).toBe("10:30");
  });

  it("recognises a returning customer by phone, however it's typed", async () => {
    const first = await book({ at: pkt(TOMORROW, "10:00") });
    const second = await book({ at: pkt(TOMORROW, "11:00"), customer: { name: "Ali K", phone: "+923001111111" } });
    expect(second.customer.id).toBe(first.customer.id);
    expect(second.customer.name).toBe("Ali Khan"); // online bookings don't rename customers
    const staff = await book({
      at: pkt(TOMORROW, "12:00"),
      source: "phone",
      customer: { name: "Ali Raza Khan", phone: "03001111111" },
    });
    expect(staff.customer.name).toBe("Ali Raza Khan"); // staff can correct the name
  });

  it("'any available' picks the next free doctor", async () => {
    await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    const { items } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: null, customer: SARA });
    expect(items[0].resourceId).toBe(drB.id);
  });

  it("refuses a time that is already taken", async () => {
    await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await expectCode(book({ at: pkt(TOMORROW, "10:15"), resourceId: drA.id, customer: SARA }), "SLOT_UNAVAILABLE");
  });

  it("refuses when every doctor is busy", async () => {
    await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await book({ at: pkt(TOMORROW, "10:00"), resourceId: drB.id, customer: SARA });
    await expectCode(book({ at: pkt(TOMORROW, "10:00"), customer: OMAR }), "SLOT_UNAVAILABLE");
  });

  it("refuses outside working hours (must finish by closing time)", async () => {
    await expectCode(book({ at: pkt(TOMORROW, "13:45"), resourceId: drA.id, source: "phone" }), "SLOT_UNAVAILABLE");
    await expectCode(book({ at: pkt(TOMORROW, "08:00"), resourceId: drA.id, source: "phone" }), "SLOT_UNAVAILABLE");
  });

  it("enforces past / minimum notice / booking window / slot grid online", async () => {
    await expectCode(book({ at: pkt(TODAY, "07:00") }), "IN_THE_PAST");
    await expectCode(book({ at: pkt(TODAY, "08:30") }), "TOO_SOON");
    await expectCode(book({ at: pkt("2027-01-15", "10:00") }), "TOO_FAR_AHEAD");
    await expectCode(book({ at: pkt(TOMORROW, "10:05") }), "INVALID_INPUT");
  });

  it("lets staff book a walk-in right now (even a few minutes late) and off-grid", async () => {
    const now = pkt(TODAY, "10:07");
    const walkIn = await book({ at: pkt(TODAY, "10:00"), source: "walk_in", now, resourceId: drA.id });
    expect(walkIn.booking.source).toBe("walk_in");
    await expect(book({ at: pkt(TODAY, "10:35"), source: "phone", now, customer: SARA })).resolves.toBeTruthy();
    await expectCode(book({ at: pkt(TODAY, "09:00"), source: "phone", now, customer: OMAR }), "IN_THE_PAST");
  });

  it("refuses phone-only services online but allows them for staff", async () => {
    await expectCode(book({ at: pkt(TOMORROW, "10:00"), serviceId: phoneOnly.id }), "SERVICE_NOT_AVAILABLE");
    await expect(book({ at: pkt(TOMORROW, "10:00"), serviceId: phoneOnly.id, source: "phone" })).resolves.toBeTruthy();
  });

  it("rejects invalid phone numbers and names with clear messages", async () => {
    await expectCode(book({ at: pkt(TOMORROW, "10:00"), customer: { name: "Ali", phone: "12345" } }), "INVALID_PHONE");
    await expectCode(book({ at: pkt(TOMORROW, "10:00"), customer: { name: " ", phone: "03001111111" } }), "INVALID_INPUT");
  });

  it("refuses a doctor who doesn't offer the service", async () => {
    await expectCode(
      book({ at: pkt(TOMORROW, "10:00"), serviceId: phoneOnly.id, resourceId: drB.id, source: "phone" }),
      "INVALID_INPUT",
    );
  });

  it("can't book another business's service", async () => {
    const other = await makeBusiness("salon");
    await expectCode(
      createBooking(testDb, {
        businessId: other.id,
        customer: ALI,
        items: [{ serviceId: consult.id }],
        startsAt: pkt(TOMORROW, "10:00"),
        source: "phone",
        now: NOW,
      }),
      "SERVICE_NOT_AVAILABLE",
    );
  });
});

// ===========================================================================
describe("two people booking at the same moment", () => {
  it("same doctor, same slot: exactly one booking wins, the rest get a friendly error", async () => {
    const people = ["0300-1000001", "0300-1000002", "0300-1000003", "0300-1000004", "0300-1000005"];
    const results = await Promise.allSettled(
      people.map((phone) =>
        book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id, customer: { name: "Racer", phone } }),
      ),
    );
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(4);
    for (const l of lost) {
      expect(l.reason).toBeInstanceOf(BookingError);
      expect(["SLOT_TAKEN", "SLOT_UNAVAILABLE"]).toContain(l.reason.code);
    }
    const rows = await testDb.select().from(bookingItems).where(eq(bookingItems.resourceId, drA.id));
    expect(rows).toHaveLength(1);
  });

  it("'any available' with two free doctors: both people get booked, on different doctors", async () => {
    const results = await Promise.all([
      book({ at: pkt(TOMORROW, "10:00"), customer: ALI }),
      book({ at: pkt(TOMORROW, "10:00"), customer: SARA }),
    ]);
    const doctors = results.map((r) => r.items[0].resourceId).sort();
    expect(doctors).toEqual([drA.id, drB.id].sort());
  });

  it("the same new customer booking twice at once doesn't create two customer records", async () => {
    await Promise.all([
      book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id }),
      book({ at: pkt(TOMORROW, "11:00"), resourceId: drA.id }),
    ]);
    const rows = await testDb.select().from(customers).where(eq(customers.businessId, biz.id));
    expect(rows).toHaveLength(1);
  });
});

// ===========================================================================
describe("cancel + slot release + slots recovered", () => {
  it("cancelling frees the slot so it shows as available again", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    expect(await slotsFor(TOMORROW, drA.id)).not.toContain("10:00");
    const cancelled = await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: NOW });
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledBy).toBe("customer");
    expect(await slotsFor(TOMORROW, drA.id)).toContain("10:00");
  });

  it("marks the new booking as a recovered slot when someone else takes it", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: NOW });
    const later = new Date(NOW.getTime() + 60_000);
    const rebook = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id, customer: SARA, now: later });
    expect(rebook.booking.recoveredFromBookingId).toBe(booking.id);

    // The same cancelled slot can't be "recovered" twice.
    await cancelBooking(testDb, { businessId: biz.id, bookingId: rebook.booking.id, by: "staff", now: later });
    const third = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id, customer: OMAR, now: later });
    expect(third.booking.recoveredFromBookingId).toBe(rebook.booking.id);
  });

  it("doesn't count a customer re-booking their own cancelled slot", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: NOW });
    const again = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    expect(again.booking.recoveredFromBookingId).toBeNull();
  });

  it("is safe to cancel twice", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    const input = { businessId: biz.id, bookingId: booking.id, by: "customer" as const, now: NOW };
    const first = await cancelBooking(testDb, input);
    const second = await cancelBooking(testDb, input);
    expect(second.cancelledAt?.getTime()).toBe(first.cancelledAt?.getTime());
  });

  it("customers can't cancel after the start; staff can't cancel a completed visit", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    const after = pkt(TOMORROW, "10:05");
    await expectCode(
      cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: after }),
      "IN_THE_PAST",
    );
    await updateBookingStatus(testDb, { businessId: biz.id, bookingId: booking.id, status: "completed", now: after });
    await expectCode(
      cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "staff", now: after }),
      "INVALID_STATUS_CHANGE",
    );
  });

  it("stops pending reminders for a cancelled booking", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    await testDb.insert(scheduledMessages).values({
      businessId: biz.id,
      bookingId: booking.id,
      kind: "reminder",
      templateKey: "reminder_soon",
      dedupeKey: "test",
      sendAt: pkt(TOMORROW, "08:00"),
    });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: NOW });
    const [msg] = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, booking.id));
    expect(msg.status).toBe("skipped");
  });

  it("can't cancel another business's booking", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    const other = await makeBusiness("salon");
    await expectCode(
      cancelBooking(testDb, { businessId: other.id, bookingId: booking.id, by: "staff", now: NOW }),
      "NOT_FOUND",
    );
  });
});

// ===========================================================================
describe("reschedule (atomic)", () => {
  const move = (bookingId: string, at: Date, by: "customer" | "staff" = "customer") =>
    rescheduleBooking(testDb, { businessId: biz.id, bookingId, startsAt: at, by, now: NOW });

  it("frees the old slot and takes the new one, keeping the same doctor", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    const { booking: moved, items } = await move(booking.id, pkt(TOMORROW, "12:00"));
    expect(pktTime(moved.startsAt)).toBe("12:00");
    expect(items[0].resourceId).toBe(drA.id);
    expect(moved.status).toBe("confirmed"); // the customer chose it, so it's confirmed
    const slots = await slotsFor(TOMORROW, drA.id);
    expect(slots).toContain("10:00");
    expect(slots).not.toContain("12:00");
  });

  it("can move to an overlapping time (10:00 -> 10:15) because its own slot is ignored", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    const { booking: moved } = await move(booking.id, pkt(TOMORROW, "10:15"));
    expect(pktTime(moved.startsAt)).toBe("10:15");
  });

  it("if the new slot is taken, NOTHING changes (old booking kept)", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await book({ at: pkt(TOMORROW, "12:00"), resourceId: drA.id, customer: SARA });
    await expectCode(move(booking.id, pkt(TOMORROW, "12:00")), "SLOT_UNAVAILABLE");

    const [still] = await testDb.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(pktTime(still.startsAt)).toBe("10:00");
    const items = await testDb.select().from(bookingItems).where(eq(bookingItems.bookingId, booking.id));
    expect(items).toHaveLength(1);
    expect(pktTime(items[0].startsAt)).toBe("10:00");
  });

  it("two customers racing to move into the same free slot: one wins", async () => {
    const a = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    const b = await book({ at: pkt(TOMORROW, "11:00"), resourceId: drA.id, customer: SARA });
    const results = await Promise.allSettled([
      move(a.booking.id, pkt(TOMORROW, "12:00")),
      move(b.booking.id, pkt(TOMORROW, "12:00")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // Exactly one booking ended up at 12:00; the loser kept their original time.
    const rows = await testDb.select().from(bookings).where(eq(bookings.businessId, biz.id));
    const times = rows.map((r) => pktTime(r.startsAt)).sort();
    expect(times.filter((t) => t === "12:00")).toHaveLength(1);
    expect([["10:00", "12:00"], ["11:00", "12:00"]]).toContainEqual(times);
  });

  it("staff can edit services and doctor at the same time", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    const { items } = await rescheduleBooking(testDb, {
      businessId: biz.id,
      bookingId: booking.id,
      startsAt: pkt(TOMORROW, "10:00"),
      items: [{ serviceId: phoneOnly.id, resourceId: drA.id }],
      by: "staff",
      now: NOW,
    });
    expect(items[0].serviceId).toBe(phoneOnly.id);
  });

  it("can't move cancelled or completed bookings", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "staff", now: NOW });
    await expectCode(move(booking.id, pkt(TOMORROW, "12:00")), "INVALID_STATUS_CHANGE");
  });

  it("customer reschedules follow the online rules (minimum notice)", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    await expectCode(move(booking.id, pkt(TODAY, "08:30")), "TOO_SOON");
  });

  it("clears the 'needs attention' warning after a successful move", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00"), resourceId: drA.id });
    await testDb.update(bookings).set({ needsAttention: "Dr. A is now on leave" }).where(eq(bookings.id, booking.id));
    const { booking: moved } = await move(booking.id, pkt(TOMORROW, "11:00"), "staff");
    expect(moved.needsAttention).toBeNull();
  });
});

// ===========================================================================
describe("status changes", () => {
  const set = (bookingId: string, status: "confirmed" | "arrived" | "completed" | "no_show" | "booked", now = NOW) =>
    updateBookingStatus(testDb, { businessId: biz.id, bookingId, status, now });

  it("moves through confirmed -> arrived -> completed", async () => {
    const { booking } = await book({ at: pkt(TODAY, "10:00"), source: "phone" });
    expect((await set(booking.id, "confirmed")).confirmedAt).toEqual(NOW);
    expect((await set(booking.id, "arrived")).status).toBe("arrived");
    expect((await set(booking.id, "completed", pkt(TODAY, "10:40"))).status).toBe("completed");
  });

  it("doesn't allow arrival / no-show for appointments more than 2 hours away", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    await expectCode(set(booking.id, "no_show"), "INVALID_STATUS_CHANGE");
  });

  it("lets staff undo a mistaken no-show", async () => {
    const { booking } = await book({ at: pkt(TODAY, "10:00"), source: "phone" });
    const later = pkt(TODAY, "10:30");
    await set(booking.id, "no_show", later);
    expect((await set(booking.id, "arrived", later)).status).toBe("arrived");
  });

  it("can't reopen a cancelled booking", async () => {
    const { booking } = await book({ at: pkt(TOMORROW, "10:00") });
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "staff", now: NOW });
    await expectCode(set(booking.id, "booked"), "INVALID_STATUS_CHANGE");
  });
});

// ===========================================================================
describe("multi-service booking (salon)", () => {
  it("books Haircut with one stylist then Facial with another, back-to-back, as ONE booking", async () => {
    const sana = await addResource("Sana", 2, 660, 1200);
    const hira = await addResource("Hira", 3, 660, 1200);
    const haircut = await addService("Haircut", 30, [sana]);
    const facial = await addService("Facial", 60, [hira]);

    const { booking, items } = await createBooking(testDb, {
      businessId: biz.id,
      customer: SARA,
      items: [{ serviceId: haircut.id }, { serviceId: facial.id }],
      startsAt: pkt(TOMORROW, "11:00"),
      source: "online",
      now: NOW,
    });
    expect(pktTime(booking.startsAt)).toBe("11:00");
    expect(pktTime(booking.endsAt)).toBe("12:30");
    expect(items.map((i) => [i.resourceId, pktTime(i.startsAt), pktTime(i.endsAt)])).toEqual([
      [sana.id, "11:00", "11:30"],
      [hira.id, "11:30", "12:30"],
    ]);
  });
});

// ===========================================================================
describe("gym classes", () => {
  let yoga: { id: string };
  let session: { id: string };

  beforeEach(async () => {
    const [cls] = await testDb
      .insert(services)
      .values({
        businessId: biz.id,
        name: "Yoga",
        kind: "class",
        durationMinutes: 60,
        defaultCapacity: 3,
        bookableOnline: false,
      })
      .returning();
    yoga = cls;
    const [s] = await testDb
      .insert(classSessions)
      .values({
        businessId: biz.id,
        serviceId: yoga.id,
        resourceId: drA.id,
        startsAt: pkt(TOMORROW, "07:00"),
        endsAt: pkt(TOMORROW, "08:00"),
        capacity: 3,
      })
      .returning();
    session = s;
  });

  const seat = (phone: string, source: "phone" | "online" = "phone") =>
    bookClassSeat(testDb, {
      businessId: biz.id,
      classSessionId: session.id,
      customer: { name: "Member", phone },
      source,
      now: NOW,
    });

  it("fills up and then closes automatically", async () => {
    expect((await seat("0300-1000001")).seatsLeft).toBe(2);
    await seat("0300-1000002");
    expect((await seat("0300-1000003")).seatsLeft).toBe(0);
    await expectCode(seat("0300-1000004"), "CLASS_FULL");

    const [summary] = await listClassSessions(testDb, biz.id, pkt(TOMORROW, "00:00"), pkt("2026-12-03", "00:00"));
    expect(summary).toMatchObject({ capacity: 3, seatsTaken: 3, seatsLeft: 0, isFull: true });
  });

  it("never goes over capacity when 6 people grab 3 seats at the same moment", async () => {
    const phones = [1, 2, 3, 4, 5, 6].map((n) => `0300-100000${n}`);
    const results = await Promise.allSettled(phones.map((p) => seat(p)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const taken = await testDb
      .select()
      .from(bookingItems)
      .where(and(eq(bookingItems.classSessionId, session.id), eq(bookingItems.active, true)));
    expect(taken).toHaveLength(3);
  });

  it("a cancellation reopens a seat", async () => {
    const first = await seat("0300-1000001");
    await seat("0300-1000002");
    await seat("0300-1000003");
    await cancelBooking(testDb, { businessId: biz.id, bookingId: first.booking.id, by: "staff", now: NOW });
    await expect(seat("0300-1000004")).resolves.toBeTruthy();
  });

  it("one seat per person per class", async () => {
    await seat("0300-1000001");
    await expectCode(seat("03001000001"), "ALREADY_IN_CLASS");
  });

  it("classes are phone-only: online seat booking is refused", async () => {
    await expectCode(seat("0300-1000001", "online"), "SERVICE_NOT_AVAILABLE");
  });

  it("class seats don't block each other (many people, one trainer)", async () => {
    await seat("0300-1000001");
    await seat("0300-1000002");
    const items = await testDb.select().from(bookingItems).where(eq(bookingItems.classSessionId, session.id));
    expect(items.every((i) => i.blocksTime === false)).toBe(true);
  });

  it("refuses cancelled classes and classes that already started", async () => {
    await testDb.update(classSessions).set({ cancelled: true }).where(eq(classSessions.id, session.id));
    await expectCode(seat("0300-1000001"), "CLASS_CANCELLED");
    await testDb.update(classSessions).set({ cancelled: false }).where(eq(classSessions.id, session.id));
    await expectCode(
      bookClassSeat(testDb, {
        businessId: biz.id,
        classSessionId: session.id,
        customer: { name: "Late", phone: "0300-1000009" },
        source: "phone",
        now: pkt(TOMORROW, "07:45"),
      }),
      "IN_THE_PAST",
    );
  });
});
