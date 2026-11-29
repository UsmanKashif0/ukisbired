/**
 * Customer action links (/b/<token>): view, confirm, cancel, reschedule,
 * stop messages – and the security rules around them.
 * Clock: Tue 1 Dec 2026, 08:00 PKT. Clinic open 08:00–20:00, 60 min notice online.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BookingError, bookClassSeat, createBooking, getAvailableSlots } from "@/lib/booking";
import { bookings, classSessions, customers, scheduledMessages } from "@/lib/db/schema";
import { createActionToken, findBookingByToken } from "@/lib/security/action-tokens";
import {
  BAD_LINK_LIMIT,
  cancelViaLink,
  confirmViaLink,
  getLinkView,
  rescheduleViaLink,
  slotsViaLink,
  stopMessagesViaLink,
} from "@/lib/public/customer-link";
import { createService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours } from "@/lib/settings/staff";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z"); // Tue 08:00 PKT
const IP = "203.0.113.9";
const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};

let biz: { id: string };
let drA: { id: string };
let drB: { id: string };
let consult: { id: string };
let checkup: { id: string };

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  drA = await createResource(testDb, biz.id, { name: "Dr. A" });
  drB = await createResource(testDb, biz.id, { name: "Dr. B" });
  consult = await createService(testDb, biz.id, { name: "Consultation", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true });
  checkup = await createService(testDb, biz.id, { name: "Check-up", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true });
  for (const dr of [drA, drB]) {
    await setResourceServices(testDb, biz.id, dr.id, [consult.id, checkup.id]);
    await setWorkingHours(testDb, biz.id, dr.id, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" })));
  }
});

async function bookWithLink(startsAt = pkt("2026-12-02", "10:00"), phone = "0300-1234567") {
  const { booking } = await createBooking(testDb, {
    businessId: biz.id,
    customer: { name: "Ayesha Malik", phone },
    items: [{ serviceId: consult.id, resourceId: drA.id }],
    startsAt,
    source: "phone",
    now: NOW,
  });
  const token = await createActionToken(testDb, booking);
  return { booking, token };
}

async function expectCode(p: Promise<unknown>, code: string, msg?: RegExp) {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(BookingError);
  expect((err as BookingError).code).toBe(code);
  if (msg) expect((err as Error).message).toMatch(msg);
}

const statusOf = async (id: string) => (await testDb.select().from(bookings).where(eq(bookings.id, id)))[0];

// ===========================================================================
describe("viewing a link", () => {
  it("shows the booking with the actions that make sense", async () => {
    const { token } = await bookWithLink();
    const view = await getLinkView(testDb, token, IP, NOW);
    expect(view).toMatchObject({ status: "booked", canConfirm: true, canCancel: true, canReschedule: true });
    expect(view.items).toEqual([expect.objectContaining({ serviceName: "Consultation", resourceName: "Dr. A", isClass: false })]);
    expect(view.customer.name).toBe("Ayesha Malik");
  });

  it("rejects unknown and expired links", async () => {
    const { token } = await bookWithLink();
    await expectCode(getLinkView(testDb, "x".repeat(43), IP, NOW), "NOT_FOUND", /expired or isn't valid/);
    await expectCode(getLinkView(testDb, token, IP, pkt("2026-12-02", "10:00")), "NOT_FOUND"); // appointment started
  });

  it("limits guessing: too many bad links from one IP are blocked", async () => {
    for (let i = 0; i < BAD_LINK_LIMIT.attempts; i++) {
      await expectCode(getLinkView(testDb, `guess${i}`.padEnd(43, "a"), IP, NOW), "NOT_FOUND");
    }
    await expectCode(getLinkView(testDb, "guessX".padEnd(43, "a"), IP, NOW), "RATE_LIMITED");
    // a real link from another IP still works
    const { token } = await bookWithLink();
    await expect(getLinkView(testDb, token, "198.51.100.1", NOW)).resolves.toBeTruthy();
  });
});

// ===========================================================================
describe("confirm and cancel", () => {
  it("confirms once (and again is harmless)", async () => {
    const { booking, token } = await bookWithLink();
    await confirmViaLink(testDb, token, IP, NOW);
    await confirmViaLink(testDb, token, IP, NOW);
    expect((await statusOf(booking.id)).status).toBe("confirmed");
    const view = await getLinkView(testDb, token, IP, NOW);
    expect(view.canConfirm).toBe(false);
  });

  it("cancels: slot is free again, reminders stop, marked as cancelled by the customer", async () => {
    const { booking, token } = await bookWithLink();
    await cancelViaLink(testDb, token, IP, NOW);
    const row = await statusOf(booking.id);
    expect(row).toMatchObject({ status: "cancelled", cancelledBy: "customer" });
    const slots = await getAvailableSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id, resourceId: drA.id }], date: "2026-12-02", mode: "online", now: NOW });
    expect(slots.map((s) => s.startsAt.getTime())).toContain(pkt("2026-12-02", "10:00").getTime());
    const msgs = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, booking.id));
    expect(msgs.every((m) => m.status === "skipped")).toBe(true);
    // the page now shows it as cancelled, with no actions
    expect(await getLinkView(testDb, token, IP, NOW)).toMatchObject({ status: "cancelled", canConfirm: false, canCancel: false, canReschedule: false });
  });

  it("a link only ever acts on its own booking", async () => {
    const a = await bookWithLink(pkt("2026-12-02", "10:00"), "0300-1111111");
    const b = await bookWithLink(pkt("2026-12-02", "11:00"), "0300-2222222");
    await cancelViaLink(testDb, a.token, IP, NOW);
    expect((await statusOf(a.booking.id)).status).toBe("cancelled");
    expect((await statusOf(b.booking.id)).status).toBe("booked");
  });
});

// ===========================================================================
describe("reschedule", () => {
  it("moves the booking with online rules; old slot freed, new one confirmed, link still valid", async () => {
    const { booking, token } = await bookWithLink();
    const { slots, timezone } = await slotsViaLink(testDb, token, IP, { items: [{ serviceId: consult.id, resourceId: drA.id }], date: "2026-12-03" }, NOW);
    expect(slots.length).toBeGreaterThan(0);
    expect(timezone).toBe("Asia/Karachi");
    const target = pkt("2026-12-03", "15:00");
    await rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: consult.id, resourceId: drA.id }], startsAt: target }, NOW);

    const row = await statusOf(booking.id);
    expect(row.startsAt).toEqual(target);
    expect(row.status).toBe("confirmed");
    // the link now lasts until the new start time
    expect(await findBookingByToken(testDb, token, pkt("2026-12-03", "14:00"))).not.toBeNull();
    // new reminders were planned for the new time
    const pending = (await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, booking.id))).filter((m) => m.status === "pending");
    expect(pending.some((m) => m.dedupeKey.endsWith(target.toISOString()))).toBe(true);
  });

  it("can switch to another doctor, but not to another service", async () => {
    const { booking, token } = await bookWithLink();
    await rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: consult.id, resourceId: drB.id }], startsAt: pkt("2026-12-02", "12:00") }, NOW);
    expect((await statusOf(booking.id)).startsAt).toEqual(pkt("2026-12-02", "12:00"));
    await expectCode(
      rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: checkup.id, resourceId: drB.id }], startsAt: pkt("2026-12-02", "13:00") }, NOW),
      "INVALID_INPUT",
      /change the service/,
    );
    await expectCode(slotsViaLink(testDb, token, IP, { items: [{ serviceId: checkup.id }], date: "2026-12-02" }, NOW), "INVALID_INPUT");
  });

  it("follows the online rules (minimum notice) and refuses taken times", async () => {
    const { token } = await bookWithLink();
    await expectCode(
      rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: consult.id, resourceId: drA.id }], startsAt: pkt("2026-12-01", "08:30") }, NOW),
      "TOO_SOON",
    );
    await bookWithLink(pkt("2026-12-02", "14:00"), "0300-9999999");
    await expectCode(
      rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: consult.id, resourceId: drA.id }], startsAt: pkt("2026-12-02", "14:00") }, NOW),
      "SLOT_UNAVAILABLE",
    );
  });

  it("class bookings can be cancelled but not rescheduled", async () => {
    const yoga = await createService(testDb, biz.id, { name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 5, bookableOnline: false, active: true });
    const [session] = await testDb
      .insert(classSessions)
      .values({ businessId: biz.id, serviceId: yoga.id, resourceId: drA.id, startsAt: pkt("2026-12-03", "07:00"), endsAt: pkt("2026-12-03", "08:00"), capacity: 5 })
      .returning();
    const seat = await bookClassSeat(testDb, { businessId: biz.id, classSessionId: session.id, customer: { name: "Yogi", phone: "0300-5555555" }, source: "phone", now: NOW });
    const token = await createActionToken(testDb, seat.booking);
    expect(await getLinkView(testDb, token, IP, NOW)).toMatchObject({ canCancel: true, canReschedule: false });
    await expectCode(
      rescheduleViaLink(testDb, token, IP, { items: [{ serviceId: yoga.id }], startsAt: pkt("2026-12-04", "07:00") }, NOW),
      "INVALID_INPUT",
    );
  });
});

// ===========================================================================
describe("stop messages", () => {
  it("opts the customer out and cancels unsent messages", async () => {
    const { booking, token } = await bookWithLink();
    await stopMessagesViaLink(testDb, token, IP, NOW);
    const [c] = await testDb.select().from(customers).where(eq(customers.id, booking.customerId));
    expect(c.optedOutAt).not.toBeNull();
    const msgs = await testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, booking.id));
    expect(msgs.every((m) => m.status === "skipped")).toBe(true);
    expect((await getLinkView(testDb, token, IP, NOW)).customer.optedOut).toBe(true);
  });
});
