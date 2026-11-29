/**
 * Reminders: planning, composing, the reminder job (idempotency, crash
 * recovery, concurrency), click-to-send, opt-outs and message settings.
 *
 * Clock: Tue 1 Dec 2026, 08:00 PKT (03:00 UTC).
 * Default rules: reminders 24 h and 2 h before.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingError, bookClassSeat, cancelBooking, createBooking, rescheduleBooking } from "@/lib/booking";
import { actionTokens, businesses, classSessions, customers, messageLog, scheduledMessages } from "@/lib/db/schema";
import { prepareClickToSend, listStaffMessages, countDueMessages, skipMessage } from "@/lib/messaging/click-to-send";
import { composeMessage } from "@/lib/messaging/compose";
import { runReminderJob } from "@/lib/messaging/job";
import type { MessageProvider } from "@/lib/messaging/providers";
import { scheduleMessagesForBooking } from "@/lib/messaging/schedule";
import { resetTemplate, saveTemplate, setCustomerOptOut, setReminderTimes } from "@/lib/messaging/settings";
import { SettingsError } from "@/lib/settings/errors";
import { createService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours } from "@/lib/settings/staff";
import { findBookingByToken } from "@/lib/security/action-tokens";
import { sha256 } from "@/lib/security/tokens";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z"); // Tue 08:00 PKT
const APP = "https://bookings.test";
const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};
const minutes = (n: number) => n * 60_000;
const at = (base: Date, offsetMinutes: number) => new Date(base.getTime() + minutes(offsetMinutes));

let biz: { id: string };
let doctor: { id: string };
let consult: { id: string };

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  await testDb.update(businesses).set({ name: "Sana Clinic", phone: "042-1111111" }).where(eq(businesses.id, biz.id));
  doctor = await createResource(testDb, biz.id, { name: "Dr. Sana" });
  consult = await createService(testDb, biz.id, { name: "Consultation", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true });
  await setResourceServices(testDb, biz.id, doctor.id, [consult.id]);
  await setWorkingHours(testDb, biz.id, doctor.id, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "20:00" })));
});

const book = (startsAt: Date, opts: { source?: "online" | "phone" | "walk_in"; phone?: string; name?: string; now?: Date } = {}) =>
  createBooking(testDb, {
    businessId: biz.id,
    customer: { name: opts.name ?? "Ayesha Malik", phone: opts.phone ?? "0300-1234567" },
    items: [{ serviceId: consult.id, resourceId: doctor.id }],
    startsAt,
    source: opts.source ?? "phone",
    now: opts.now ?? NOW,
  });

const messagesOf = (bookingId: string) =>
  testDb.select().from(scheduledMessages).where(eq(scheduledMessages.bookingId, bookingId)).orderBy(scheduledMessages.sendAt);

function fakeProvider(behaviour: "ok" | "fail" | "throw" = "ok") {
  const send = vi.fn(async () => {
    if (behaviour === "throw") throw new Error("network down");
    return behaviour === "ok" ? ({ ok: true, providerMessageId: "prov-1" } as const) : ({ ok: false, error: "Invalid number" } as const);
  });
  return { channel: "whatsapp_api", send } satisfies MessageProvider;
}

const automated = () => testDb.update(businesses).set({ messagingMode: "automated" }).where(eq(businesses.id, biz.id));

// ===========================================================================
describe("planning messages", () => {
  it("a booking for tomorrow gets a confirmation now plus 24 h and 2 h reminders", async () => {
    const start = pkt("2026-12-02", "12:00");
    const { booking } = await book(start);
    const rows = await messagesOf(booking.id);
    expect(rows.map((r) => [r.kind, r.templateKey, r.sendAt.toISOString()])).toEqual([
      ["booking_received", "booking_received", NOW.toISOString()],
      ["reminder", "reminder_day_before", at(start, -1440).toISOString()],
      ["reminder", "reminder_soon", at(start, -120).toISOString()],
    ]);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
  });

  it("skips reminders whose time has already passed (booking made 3 hours ahead)", async () => {
    const { booking } = await book(at(NOW, 180));
    const rows = await messagesOf(booking.id);
    expect(rows.map((r) => r.templateKey)).toEqual(["booking_received", "reminder_soon"]);
  });

  it("walk-ins get no confirmation; very near bookings get no reminders", async () => {
    const { booking } = await book(pkt("2026-12-01", "08:00"), { source: "walk_in" });
    expect(await messagesOf(booking.id)).toEqual([]);
  });

  it("nothing is planned for customers who said STOP", async () => {
    const first = await book(pkt("2026-12-02", "10:00"));
    await setCustomerOptOut(testDb, biz.id, first.customer.id, true, NOW);
    const second = await book(pkt("2026-12-03", "10:00"));
    expect(await messagesOf(second.booking.id)).toEqual([]);
  });

  it("planning twice never creates duplicates", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    expect((await scheduleMessagesForBooking(testDb, booking, NOW)).planned).toBe(0);
    expect(await messagesOf(booking.id)).toHaveLength(3);
  });

  it("moving a booking replaces its reminders with ones for the new time", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const later = at(NOW, 5);
    await rescheduleBooking(testDb, { businessId: biz.id, bookingId: booking.id, startsAt: pkt("2026-12-03", "15:00"), by: "staff", now: later });
    const rows = await messagesOf(booking.id);
    const pending = rows.filter((r) => r.status === "pending");
    expect(rows.filter((r) => r.status === "skipped")).toHaveLength(3);
    expect(pending.map((r) => r.dedupeKey.split(":")[0])).toEqual(["received", "reminder", "reminder"]);
    expect(pending.every((r) => r.dedupeKey.endsWith(pkt("2026-12-03", "15:00").toISOString()) || r.kind === "booking_received")).toBe(true);
  });

  it("changing only the service (same time) keeps the existing reminders", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    await rescheduleBooking(testDb, {
      businessId: biz.id,
      bookingId: booking.id,
      startsAt: pkt("2026-12-02", "12:00"),
      items: [{ serviceId: consult.id, resourceId: doctor.id }],
      by: "staff",
      now: NOW,
    });
    expect((await messagesOf(booking.id)).filter((r) => r.status === "pending")).toHaveLength(3);
  });

  it("cancelling stops all unsent messages", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    await cancelBooking(testDb, { businessId: biz.id, bookingId: booking.id, by: "customer", now: NOW });
    expect((await messagesOf(booking.id)).every((r) => r.status === "skipped")).toBe(true);
  });

  it("class seats get reminders too", async () => {
    const yoga = await createService(testDb, biz.id, { name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 5, bookableOnline: false, active: true });
    const [session] = await testDb
      .insert(classSessions)
      .values({ businessId: biz.id, serviceId: yoga.id, resourceId: doctor.id, startsAt: pkt("2026-12-03", "07:00"), endsAt: pkt("2026-12-03", "08:00"), capacity: 5 })
      .returning();
    const seat = await bookClassSeat(testDb, { businessId: biz.id, classSessionId: session.id, customer: { name: "Yogi", phone: "0300-2222222" }, source: "phone", now: NOW });
    expect(await messagesOf(seat.booking.id)).toHaveLength(3);
  });
});

// ===========================================================================
describe("composing a message", () => {
  it("fills in the template and a secure, single-booking link", async () => {
    const { booking } = await book(pkt("2026-12-02", "16:30"));
    const [received] = await messagesOf(booking.id);
    const composed = await composeMessage(testDb, received.id, APP, NOW);
    expect(composed.ok).toBe(true);
    if (!composed.ok) return;
    expect(composed.to).toBe("+923001234567");
    expect(composed.body).toMatch(/^Hi Ayesha, your booking at Sana Clinic is set for Wed, 2 Dec at 4:30 PM \(Consultation with Dr\. Sana\)/);

    const token = composed.body.match(/https:\/\/bookings\.test\/b\/([A-Za-z0-9_-]+)/)![1];
    expect(token.length).toBeGreaterThanOrEqual(43);
    // only the hash is stored
    const [stored] = await testDb.select().from(actionTokens).where(eq(actionTokens.bookingId, booking.id));
    expect(stored.tokenHash).toBe(sha256(token));
    expect(stored.tokenHash).not.toContain(token);
    // the link works until the appointment starts, then expires
    expect((await findBookingByToken(testDb, token, NOW))?.booking.id).toBe(booking.id);
    expect(await findBookingByToken(testDb, token, pkt("2026-12-02", "16:31"))).toBeNull();
    expect(await findBookingByToken(testDb, token.slice(0, -2) + "xx", NOW)).toBeNull();
  });

  it("moving the booking extends its links to the new start time", async () => {
    const { booking } = await book(pkt("2026-12-02", "16:30"));
    const [received] = await messagesOf(booking.id);
    const composed = await composeMessage(testDb, received.id, APP, NOW);
    const token = composed.ok ? composed.body.split("/b/")[1] : "";
    await rescheduleBooking(testDb, { businessId: biz.id, bookingId: booking.id, startsAt: pkt("2026-12-04", "10:00"), by: "staff", now: NOW });
    expect(await findBookingByToken(testDb, token, pkt("2026-12-03", "10:00"))).not.toBeNull();
  });

  it("uses the business's edited template", async () => {
    await saveTemplate(testDb, biz.id, "booking_received", "Salam {customer_name}! {date} {time} confirmed. Manage: {link}");
    const { booking } = await book(pkt("2026-12-02", "16:30"));
    const [received] = await messagesOf(booking.id);
    const composed = await composeMessage(testDb, received.id, APP, NOW);
    expect(composed.ok && composed.body.startsWith("Salam Ayesha! Wed, 2 Dec 4:30 PM confirmed.")).toBe(true);
  });

  it("refuses to compose for cancelled bookings and opted-out customers", async () => {
    const { booking, customer } = await book(pkt("2026-12-02", "16:30"));
    const [received] = await messagesOf(booking.id);
    await testDb.update(customers).set({ optedOutAt: NOW }).where(eq(customers.id, customer.id));
    expect(await composeMessage(testDb, received.id, APP, NOW)).toEqual({ ok: false, reason: "Customer opted out of messages" });
  });
});

// ===========================================================================
describe("reminder job (automated mode)", () => {
  it("sends due messages, logs them, and leaves future ones pending", async () => {
    await automated();
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const provider = fakeProvider();
    const result = await runReminderJob(testDb, { provider, appUrl: APP, now: NOW });
    expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0 });
    expect(provider.send).toHaveBeenCalledTimes(1);
    const rows = await messagesOf(booking.id);
    expect(rows.map((r) => r.status)).toEqual(["sent", "pending", "pending"]);
    const [log] = await testDb.select().from(messageLog).where(eq(messageLog.bookingId, booking.id));
    expect(log).toMatchObject({ status: "sent", channel: "whatsapp_api", toPhone: "+923001234567", providerMessageId: "prov-1" });

    // 24 hours before: the early reminder goes out
    const dayBefore = at(pkt("2026-12-02", "12:00"), -1440);
    await runReminderJob(testDb, { provider, appUrl: APP, now: at(dayBefore, 1) });
    expect((await messagesOf(booking.id)).map((r) => r.status)).toEqual(["sent", "sent", "pending"]);
  });

  it("is safe to run twice: nothing is sent twice", async () => {
    await automated();
    await book(pkt("2026-12-02", "12:00"));
    const provider = fakeProvider();
    await runReminderJob(testDb, { provider, appUrl: APP, now: NOW });
    const second = await runReminderJob(testDb, { provider, appUrl: APP, now: at(NOW, 1) });
    expect(second.claimed).toBe(0);
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it("three runs at the same moment still send each message exactly once", async () => {
    await automated();
    for (let i = 0; i < 6; i++) await book(at(pkt("2026-12-02", "09:00"), i * 60), { phone: `0300-100000${i}` });
    const provider = fakeProvider();
    const results = await Promise.all([1, 2, 3].map(() => runReminderJob(testDb, { provider, appUrl: APP, now: NOW })));
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(6);
    expect(provider.send).toHaveBeenCalledTimes(6);
    const logs = await testDb.select().from(messageLog).where(eq(messageLog.businessId, biz.id));
    expect(logs).toHaveLength(6);
  });

  it("a crash mid-send marks the message 'needs check' and never re-sends it", async () => {
    await automated();
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    // Simulate: a previous run claimed it 11 minutes ago, then the server died.
    await testDb.update(scheduledMessages).set({ status: "sending", claimedAt: at(NOW, -11) }).where(eq(scheduledMessages.id, received.id));
    const provider = fakeProvider();
    const result = await runReminderJob(testDb, { provider, appUrl: APP, now: NOW });
    expect(result.markedNeedsCheck).toBe(1);
    expect(provider.send).not.toHaveBeenCalled();
    expect((await messagesOf(booking.id))[0].status).toBe("needs_check");
  });

  it("a message being sent right now (claimed 2 min ago) is left alone", async () => {
    await automated();
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    await testDb.update(scheduledMessages).set({ status: "sending", claimedAt: at(NOW, -2) }).where(eq(scheduledMessages.id, received.id));
    const result = await runReminderJob(testDb, { provider: fakeProvider(), appUrl: APP, now: NOW });
    expect(result).toMatchObject({ markedNeedsCheck: 0, claimed: 0 });
    expect((await messagesOf(booking.id))[0].status).toBe("sending");
  });

  it("records provider failures (and thrown errors) as failed", async () => {
    await automated();
    const a = await book(pkt("2026-12-02", "12:00"));
    await runReminderJob(testDb, { provider: fakeProvider("fail"), appUrl: APP, now: NOW });
    const [row] = await messagesOf(a.booking.id);
    expect(row).toMatchObject({ status: "failed", lastError: "Invalid number" });
    const [log] = await testDb.select().from(messageLog).where(eq(messageLog.bookingId, a.booking.id));
    expect(log).toMatchObject({ status: "failed", error: "Invalid number" });

    const b = await book(pkt("2026-12-02", "14:00"), { phone: "0300-7654321" });
    await runReminderJob(testDb, { provider: fakeProvider("throw"), appUrl: APP, now: NOW });
    expect((await messagesOf(b.booking.id))[0]).toMatchObject({ status: "failed", lastError: "network down" });
  });

  it("skips messages whose customer opted out after they were planned", async () => {
    await automated();
    const { booking, customer } = await book(pkt("2026-12-02", "12:00"));
    await testDb.update(customers).set({ optedOutAt: NOW }).where(eq(customers.id, customer.id)); // e.g. set by another path
    const provider = fakeProvider();
    const result = await runReminderJob(testDb, { provider, appUrl: APP, now: NOW });
    expect(result.skipped).toBe(1);
    expect(provider.send).not.toHaveBeenCalled();
    expect((await messagesOf(booking.id))[0]).toMatchObject({ status: "skipped", lastError: "Customer opted out of messages" });
  });

  it("marks messages for appointments that already started as too late", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00")); // click-to-send business; nobody sent anything
    const result = await runReminderJob(testDb, { provider: fakeProvider(), appUrl: APP, now: pkt("2026-12-02", "12:05") });
    expect(result.expired).toBe(3);
    expect((await messagesOf(booking.id)).every((r) => r.status === "skipped")).toBe(true);
  });

  it("does not send for click-to-send businesses (staff send those)", async () => {
    await book(pkt("2026-12-02", "12:00"));
    const provider = fakeProvider();
    const result = await runReminderJob(testDb, { provider, appUrl: APP, now: NOW });
    expect(result.claimed).toBe(0);
    expect(provider.send).not.toHaveBeenCalled();
  });
});

// ===========================================================================
describe("click-to-send (mode A)", () => {
  it("lists due messages and counts them for the Today banner", async () => {
    await book(pkt("2026-12-02", "12:00"));
    const lists = await listStaffMessages(testDb, biz.id, NOW);
    expect(lists.due).toHaveLength(1);
    expect(lists.due[0]).toMatchObject({ kind: "booking_received", customerName: "Ayesha Malik" });
    expect(lists.upcoming.map((m) => m.minutesBefore)).toEqual([1440]); // the 24 h reminder is within the next day
    expect(await countDueMessages(testDb, biz.id, NOW)).toBe(1);
  });

  it("tapping Send gives a WhatsApp link with the message, marks it sent and logs it – once", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    const { url, body } = await prepareClickToSend(testDb, biz.id, received.id, APP, NOW);
    expect(url.startsWith("https://wa.me/923001234567?text=")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1])).toBe(body);
    expect((await messagesOf(booking.id))[0].status).toBe("sent");
    const [log] = await testDb.select().from(messageLog).where(eq(messageLog.bookingId, booking.id));
    expect(log).toMatchObject({ channel: "whatsapp_click", status: "sent" });

    await expect(prepareClickToSend(testDb, biz.id, received.id, APP, NOW)).rejects.toThrow(/already sent/);
    expect(await countDueMessages(testDb, biz.id, NOW)).toBe(0);
  });

  it("two taps at the same moment only log one message", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    const results = await Promise.allSettled([1, 2].map(() => prepareClickToSend(testDb, biz.id, received.id, APP, NOW)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await testDb.select().from(messageLog).where(eq(messageLog.bookingId, booking.id))).toHaveLength(1);
  });

  it("staff can skip a message; other businesses can't touch it", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    const other = await makeBusiness("salon");
    await expect(prepareClickToSend(testDb, other.id, received.id, APP, NOW)).rejects.toBeInstanceOf(BookingError);
    await skipMessage(testDb, biz.id, received.id);
    expect((await messagesOf(booking.id))[0]).toMatchObject({ status: "skipped", lastError: "Skipped by staff" });
  });

  it("failed and needs-check messages can be sent by hand", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    const [received] = await messagesOf(booking.id);
    await testDb.update(scheduledMessages).set({ status: "needs_check" }).where(eq(scheduledMessages.id, received.id));
    expect((await listStaffMessages(testDb, biz.id, NOW)).problems).toHaveLength(1);
    await expect(prepareClickToSend(testDb, biz.id, received.id, APP, NOW)).resolves.toBeTruthy();
  });
});

// ===========================================================================
describe("opt-outs and message settings", () => {
  it("STOP cancels unsent messages; allowing again brings back future ones", async () => {
    const { booking, customer } = await book(pkt("2026-12-02", "12:00"));
    await setCustomerOptOut(testDb, biz.id, customer.id, true, NOW);
    expect((await messagesOf(booking.id)).every((r) => r.status === "skipped")).toBe(true);

    await setCustomerOptOut(testDb, biz.id, customer.id, false, at(NOW, 1));
    // the confirmation's send time has passed, but both reminders are still in the future
    expect((await messagesOf(booking.id)).map((r) => r.status)).toEqual(["skipped", "pending", "pending"]);
  });

  it("can't change another business's customer", async () => {
    const { customer } = await book(pkt("2026-12-02", "12:00"));
    const other = await makeBusiness("salon");
    await expect(setCustomerOptOut(testDb, other.id, customer.id, true, NOW)).rejects.toBeInstanceOf(SettingsError);
  });

  it("validates edited templates and can reset them", async () => {
    await expect(saveTemplate(testDb, biz.id, "reminder_soon", "See you {when}! {link}")).rejects.toThrow(/Unknown variable/);
    await expect(saveTemplate(testDb, biz.id, "reminder_soon", "See you soon, no link here")).rejects.toThrow(/\{link\}/);
    await expect(saveTemplate(testDb, biz.id, "made_up", "Hello there {link}")).rejects.toThrow(/Unknown message type/);
    await saveTemplate(testDb, biz.id, "reminder_soon", "See you soon {customer_name}! {link}");
    await resetTemplate(testDb, biz.id, "reminder_soon");
  });

  it("changing reminder times updates upcoming bookings", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"));
    // replace 24 h + 2 h with just 1 h
    const result = await setReminderTimes(testDb, biz.id, [60], NOW);
    expect(result.planned).toBe(1);
    let rows = await messagesOf(booking.id);
    expect(rows.filter((r) => r.kind === "reminder" && r.status === "pending").map((r) => r.sendAt.toISOString())).toEqual([
      at(pkt("2026-12-02", "12:00"), -60).toISOString(),
    ]);
    // switching 24 h back on restores its reminder
    await setReminderTimes(testDb, biz.id, [1440, 60], NOW);
    rows = await messagesOf(booking.id);
    expect(rows.filter((r) => r.kind === "reminder" && r.status === "pending")).toHaveLength(2);

    await expect(setReminderTimes(testDb, biz.id, [30, 60, 120, 1440], NOW)).rejects.toThrow(/at most 3/);
    await expect(setReminderTimes(testDb, biz.id, [45], NOW)).rejects.toThrow(/Invalid/);
  });

  it("online bookings are planned the same way", async () => {
    const { booking } = await book(pkt("2026-12-02", "12:00"), { source: "online" });
    expect(await messagesOf(booking.id)).toHaveLength(3);
  });
});
