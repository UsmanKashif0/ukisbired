/**
 * Settings changes, and flagging bookings that a change affects.
 * Clock: Tue 1 Dec 2026, 08:00 PKT. Bookings are on Wed 2 Dec.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bookClassSeat, createBooking, getAvailableSlots, rescheduleBooking } from "@/lib/booking";
import { bookings, businesses, classSessions, resourceServices, resources, services, workingHours } from "@/lib/db/schema";
import { recheckFutureBookings } from "@/lib/settings/attention";
import { updateBusinessSettings } from "@/lib/settings/business";
import { cancelClassSession, createClassSessions, updateClassCapacity } from "@/lib/settings/class-timetable";
import { SettingsError } from "@/lib/settings/errors";
import { createService, updateService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours, updateResource, validateHours } from "@/lib/settings/staff";
import { addTimeOff, deleteTimeOff, listUpcomingTimeOff } from "@/lib/settings/time-off";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z");
const WED = "2026-12-02"; // weekday 3
const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};

let biz: { id: string };
let doctor: { id: string; name: string };
let consult: { id: string };

const weekHours = (start = "10:00", end = "14:00") =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start, end }));

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  doctor = await createResource(testDb, biz.id, { name: "Dr. Sana", title: "GP" });
  consult = await createService(testDb, biz.id, {
    name: "Consultation",
    kind: "appointment",
    durationMinutes: 30,
    bookableOnline: true,
    active: true,
  });
  await setResourceServices(testDb, biz.id, doctor.id, [consult.id]);
  await setWorkingHours(testDb, biz.id, doctor.id, weekHours());
});

const book = (hhmm: string, phone = "0300-1000001") =>
  createBooking(testDb, {
    businessId: biz.id,
    customer: { name: "Patient", phone },
    items: [{ serviceId: consult.id, resourceId: doctor.id }],
    startsAt: pkt(WED, hhmm),
    source: "phone",
    now: NOW,
  });
const flagOf = async (bookingId: string) =>
  (await testDb.select().from(bookings).where(eq(bookings.id, bookingId)))[0].needsAttention;

const expectSettingsError = async (p: Promise<unknown>, msg: RegExp) => {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(SettingsError);
  expect((err as Error).message).toMatch(msg);
};

// ===========================================================================
describe("working hours", () => {
  it("validates times, order and overlaps", () => {
    expect(validateHours([{ weekday: 1, start: "09:00", end: "13:00" }, { weekday: 1, start: "14:00", end: "18:00" }])).toHaveLength(2);
    expect(validateHours([{ weekday: 1, start: "18:00", end: "24:00" }])[0].endMinute).toBe(1440);
    expect(validateHours([{ weekday: 1, start: "18:00", end: "00:00" }])[0].endMinute).toBe(1440); // open till midnight
    expect(() => validateHours([{ weekday: 1, start: "14:00", end: "10:00" }])).toThrow(/after the opening time/);
    expect(() => validateHours([{ weekday: 1, start: "9am", end: "10:00" }])).toThrow(/times like/);
    expect(() =>
      validateHours([{ weekday: 2, start: "09:00", end: "13:00" }, { weekday: 2, start: "12:00", end: "15:00" }]),
    ).toThrow(/Tuesday: time ranges overlap/);
    expect(() => validateHours([{ weekday: 7, start: "09:00", end: "10:00" }])).toThrow(/Invalid day/);
  });

  it("new hours immediately change the free slots", async () => {
    await setWorkingHours(testDb, biz.id, doctor.id, weekHours("16:00", "18:00"));
    const slots = await getAvailableSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id }], date: WED, mode: "staff", now: NOW });
    expect(slots[0].startsAt).toEqual(pkt(WED, "16:00"));
  });

  it("flags bookings that fall outside new hours, and clears the flag when hours are restored", async () => {
    const early = await book("10:00");
    const late = await book("13:00", "0300-1000002");
    const result = await setWorkingHours(testDb, biz.id, doctor.id, weekHours("12:00", "14:00"));
    expect(result).toEqual({ flagged: 1, cleared: 0 });
    expect(await flagOf(early.booking.id)).toMatch(/Dr\. Sana is no longer working at this time/);
    expect(await flagOf(late.booking.id)).toBeNull();

    const restored = await setWorkingHours(testDb, biz.id, doctor.id, weekHours());
    expect(restored).toEqual({ flagged: 0, cleared: 1 });
    expect(await flagOf(early.booking.id)).toBeNull();
  });

  it("closing a whole day (no hours) flags that day's bookings", async () => {
    const b = await book("10:00");
    await setWorkingHours(testDb, biz.id, doctor.id, weekHours().filter((h) => h.weekday !== 3));
    expect(await flagOf(b.booking.id)).toMatch(/no longer working/);
  });

  it("rescheduling a flagged booking to a valid time clears its warning", async () => {
    const b = await book("10:00");
    await setWorkingHours(testDb, biz.id, doctor.id, weekHours("12:00", "14:00"));
    await rescheduleBooking(testDb, { businessId: biz.id, bookingId: b.booking.id, startsAt: pkt(WED, "12:00"), by: "staff", now: NOW });
    expect(await flagOf(b.booking.id)).toBeNull();
  });
});

// ===========================================================================
describe("time off", () => {
  it("flags bookings during a staff member's leave, with the reason", async () => {
    const b = await book("11:00");
    const result = await addTimeOff(testDb, biz.id, { resourceId: doctor.id, startDate: WED, endDate: WED, allDay: true, reason: "Sick" }, NOW);
    expect(result.flagged).toBe(1);
    expect(await flagOf(b.booking.id)).toBe("Dr. Sana is on leave at this time (Sick). Please call the customer to reschedule.");

    // Deleting the time off removes the warning again.
    expect(await deleteTimeOff(testDb, biz.id, result.timeOff.id)).toEqual({ flagged: 0, cleared: 1 });
    expect(await flagOf(b.booking.id)).toBeNull();
  });

  it("partial-day leave only flags overlapping bookings", async () => {
    const morning = await book("10:00");
    const afternoon = await book("13:00", "0300-1000002");
    await addTimeOff(testDb, biz.id, { resourceId: doctor.id, startDate: WED, endDate: WED, allDay: false, startTime: "12:30", endTime: "14:00" }, NOW);
    expect(await flagOf(morning.booking.id)).toBeNull();
    expect(await flagOf(afternoon.booking.id)).toMatch(/on leave/);
  });

  it("a whole-business closure (e.g. Eid) flags everyone's bookings", async () => {
    const b = await book("10:00");
    await addTimeOff(testDb, biz.id, { resourceId: null, startDate: WED, endDate: "2026-12-04", allDay: true, reason: "Eid holidays" }, NOW);
    expect(await flagOf(b.booking.id)).toMatch(/The business is closed at this time \(Eid holidays\)/);
    const list = await listUpcomingTimeOff(testDb, biz.id, NOW);
    expect(list).toHaveLength(1);
    expect(list[0].resourceName).toBeNull();
    // all-day "2 Dec to 4 Dec" ends at midnight starting 5 Dec, Karachi time
    expect(list[0].endsAt).toEqual(pkt("2026-12-05", "00:00"));
  });

  it("rejects bad ranges, the past and other businesses' staff", async () => {
    await expectSettingsError(addTimeOff(testDb, biz.id, { resourceId: doctor.id, startDate: WED, endDate: WED, allDay: false, startTime: "14:00", endTime: "10:00" }, NOW), /after the start/);
    await expectSettingsError(addTimeOff(testDb, biz.id, { resourceId: doctor.id, startDate: "2026-11-01", endDate: "2026-11-02", allDay: true }, NOW), /in the past/);
    const other = await makeBusiness("salon");
    await expectSettingsError(addTimeOff(testDb, other.id, { resourceId: doctor.id, startDate: WED, endDate: WED, allDay: true }, NOW), /not found/);
  });
});

// ===========================================================================
describe("staff and services", () => {
  it("deactivating a staff member flags their upcoming bookings and hides them from new ones", async () => {
    const b = await book("10:00");
    await updateResource(testDb, biz.id, doctor.id, { name: "Dr. Sana", title: "GP", active: false });
    expect(await flagOf(b.booking.id)).toMatch(/Dr\. Sana is no longer available/);
    await expect(
      getAvailableSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id }], date: WED, mode: "staff", now: NOW }),
    ).rejects.toThrow(/Nobody is currently offering/);
  });

  it("removing a service from someone flags bookings for that service", async () => {
    const b = await book("10:00");
    await setResourceServices(testDb, biz.id, doctor.id, []);
    expect(await flagOf(b.booking.id)).toMatch(/no longer offers Consultation/);
  });

  it("doesn't flag past, cancelled or completed bookings", async () => {
    const b = await book("10:00");
    await testDb.update(bookings).set({ status: "completed" }).where(eq(bookings.id, b.booking.id));
    await setWorkingHours(testDb, biz.id, doctor.id, []);
    expect(await flagOf(b.booking.id)).toBeNull();
  });

  it("validates service details and keeps the kind fixed", async () => {
    await expectSettingsError(createService(testDb, biz.id, { name: "X", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true }), /service name/);
    await expectSettingsError(createService(testDb, biz.id, { name: "Long", kind: "appointment", durationMinutes: 3, bookableOnline: true, active: true }), /between 5 and 480/);
    await expectSettingsError(createService(testDb, biz.id, { name: "Yoga", kind: "class", durationMinutes: 60, bookableOnline: false, active: true }), /Class size/);
    const updated = await updateService(testDb, biz.id, consult.id, { name: "Consultation", durationMinutes: 45, pricePkr: 2500, bookableOnline: false, active: true });
    expect(updated).toMatchObject({ durationMinutes: 45, pricePkr: 2500, bookableOnline: false, kind: "appointment" });
  });

  it("can't edit another business's staff or services", async () => {
    const other = await makeBusiness("salon");
    await expectSettingsError(updateResource(testDb, other.id, doctor.id, { name: "Hacked", active: true }), /not found/);
    await expectSettingsError(updateService(testDb, other.id, consult.id, { name: "Hacked", durationMinutes: 30, bookableOnline: true, active: true }), /not found/);
    await expectSettingsError(setResourceServices(testDb, biz.id, doctor.id, [(await createService(testDb, other.id, { name: "Theirs", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true })).id]), /Unknown service/);
  });

  it("new staff get the next display position", async () => {
    const second = await createResource(testDb, biz.id, { name: "Dr. Bilal" });
    const rows = await testDb.select().from(resources).where(eq(resources.businessId, biz.id));
    expect(rows.find((r) => r.id === second.id)?.sortOrder).toBe(1);
  });
});

// ===========================================================================
describe("business settings", () => {
  it("saves valid settings and rejects invalid ones", async () => {
    const row = await updateBusinessSettings(testDb, biz.id, { name: "Sana Clinic", phone: "042-1234567", minNoticeMinutes: 120, maxAdvanceDays: 14, slotStepMinutes: 30 });
    expect(row).toMatchObject({ name: "Sana Clinic", minNoticeMinutes: 120, maxAdvanceDays: 14, slotStepMinutes: 30 });
    await expectSettingsError(updateBusinessSettings(testDb, biz.id, { name: "Sana Clinic", minNoticeMinutes: 60, maxAdvanceDays: 30, slotStepMinutes: 7 }), /time-slot gap/);
    await expectSettingsError(updateBusinessSettings(testDb, biz.id, { name: "Sana Clinic", minNoticeMinutes: -5, maxAdvanceDays: 30, slotStepMinutes: 15 }), /Minimum notice/);
    const [saved] = await testDb.select().from(businesses).where(eq(businesses.id, biz.id));
    expect(saved.slug).toMatch(/^test-clinic-/); // the booking link never changes
  });
});

// ===========================================================================
describe("class timetable", () => {
  let yoga: { id: string };
  let coach: { id: string };

  beforeEach(async () => {
    coach = doctor; // reuse the same person as the trainer
    yoga = await createService(testDb, biz.id, { name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 12, bookableOnline: false, active: true });
  });

  it("creates weekly sessions at the same local time each week", async () => {
    const result = await createClassSessions(testDb, biz.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "07:00", repeatWeeks: 4 }, NOW);
    expect(result).toEqual({ created: 4, skipped: [] });
    const rows = await testDb.select().from(classSessions).where(eq(classSessions.businessId, biz.id));
    expect(rows.map((r) => r.startsAt.toISOString()).sort()).toEqual([
      "2026-12-02T02:00:00.000Z",
      "2026-12-09T02:00:00.000Z",
      "2026-12-16T02:00:00.000Z",
      "2026-12-23T02:00:00.000Z",
    ]);
    expect(rows.every((r) => r.capacity === 12)).toBe(true);
  });

  it("skips weeks where the trainer is busy instead of double-booking them", async () => {
    await book("10:00"); // 1-on-1 on WED 10:00-10:30
    const result = await createClassSessions(testDb, biz.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "10:00", repeatWeeks: 2 }, NOW);
    expect(result.created).toBe(1);
    expect(result.skipped).toEqual([{ date: "Wed, 2 Dec", reason: "Dr. Sana is busy" }]);
  });

  it("a new class blocks the trainer's 1-on-1 slots", async () => {
    await createClassSessions(testDb, biz.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "11:00", repeatWeeks: 1 }, NOW);
    const slots = await getAvailableSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id }], date: WED, mode: "staff", now: NOW });
    expect(slots.map((s) => s.startsAt.getTime())).not.toContain(pkt(WED, "11:00").getTime());
  });

  it("capacity can't drop below the number already booked", async () => {
    await createClassSessions(testDb, biz.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "07:00", repeatWeeks: 1, capacity: 3 }, NOW);
    const [session] = await testDb.select().from(classSessions).where(eq(classSessions.businessId, biz.id));
    for (const p of ["0300-2000001", "0300-2000002"]) {
      await bookClassSeat(testDb, { businessId: biz.id, classSessionId: session.id, customer: { name: "Yogi", phone: p }, source: "phone", now: NOW });
    }
    await expectSettingsError(updateClassCapacity(testDb, biz.id, session.id, 1), /at least 2 spots/);
    expect(await updateClassCapacity(testDb, biz.id, session.id, 2)).toEqual({ capacity: 2, taken: 2 });
  });

  it("cancelling a class cancels its seats and marks them so staff tell the customers", async () => {
    await createClassSessions(testDb, biz.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "07:00", repeatWeeks: 1 }, NOW);
    const [session] = await testDb.select().from(classSessions).where(eq(classSessions.businessId, biz.id));
    const seat = await bookClassSeat(testDb, { businessId: biz.id, classSessionId: session.id, customer: { name: "Yogi", phone: "0300-2000001" }, source: "phone", now: NOW });
    expect(await cancelClassSession(testDb, biz.id, session.id, NOW)).toEqual({ affectedBookings: 1 });
    const [b] = await testDb.select().from(bookings).where(eq(bookings.id, seat.booking.id));
    expect(b.status).toBe("cancelled");
    expect(b.needsAttention).toMatch(/class was cancelled/);
    // Cancelling twice is harmless
    expect(await cancelClassSession(testDb, biz.id, session.id, NOW)).toEqual({ affectedBookings: 0 });
  });

  it("refuses non-class services and other businesses", async () => {
    await expectSettingsError(createClassSessions(testDb, biz.id, { serviceId: consult.id, resourceId: coach.id, date: WED, startTime: "07:00", repeatWeeks: 1 }, NOW), /choose a class/);
    const other = await makeBusiness("gym");
    await expectSettingsError(createClassSessions(testDb, other.id, { serviceId: yoga.id, resourceId: coach.id, date: WED, startTime: "07:00", repeatWeeks: 1 }, NOW), /choose a class/);
  });
});

// ===========================================================================
describe("recheck", () => {
  it("does nothing (and changes nothing) when all bookings are fine", async () => {
    await book("10:00");
    expect(await recheckFutureBookings(testDb, biz.id, NOW)).toEqual({ flagged: 0, cleared: 0 });
  });

  it("combines several reasons into one message", async () => {
    const b = await book("10:00");
    await testDb.delete(resourceServices).where(eq(resourceServices.resourceId, doctor.id));
    await testDb.delete(workingHours).where(eq(workingHours.resourceId, doctor.id));
    await recheckFutureBookings(testDb, biz.id, NOW);
    expect(await flagOf(b.booking.id)).toBe(
      "Dr. Sana no longer offers Consultation. Dr. Sana is no longer working at this time. Please call the customer to reschedule.",
    );
  });

  it("ignores other businesses' bookings", async () => {
    await book("10:00");
    const other = await makeBusiness("salon");
    await testDb.update(services).set({ active: false }).where(eq(services.id, consult.id));
    expect(await recheckFutureBookings(testDb, other.id, NOW)).toEqual({ flagged: 0, cleared: 0 });
  });
});
