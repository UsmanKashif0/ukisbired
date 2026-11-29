/**
 * Public online booking: what customers can see, and the spam protection.
 * Clock: Tue 1 Dec 2026, 08:00 PKT. The clinic is open 10:00–14:00 every day.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingError, type BookingErrorCode } from "@/lib/booking";
import { createService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours, updateResource } from "@/lib/settings/staff";
import {
  LIMITS,
  createOnlineBooking,
  findBusinessBySlug,
  getPublicCatalog,
  getPublicSlots,
} from "@/lib/public/booking";
import { checkFormToken, issueFormToken } from "@/lib/security/form-token";
import { localToUtc } from "@/lib/time";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T03:00:00Z"); // Tue 08:00 PKT
const TOMORROW = "2026-12-02";
const pkt = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return localToUtc(date, h * 60 + m);
};
/** A form ticket issued 10 seconds before NOW (a normal human). */
const ticket = () => issueFormToken(new Date(NOW.getTime() - 10_000));

let biz: Awaited<ReturnType<typeof makeBusiness>>;
let doctor: { id: string };
let consult: { id: string };
let phoneOnly: { id: string };

beforeEach(async () => {
  await resetDb();
  biz = await makeBusiness("clinic");
  doctor = await createResource(testDb, biz.id, { name: "Dr. Online" });
  const retired = await createResource(testDb, biz.id, { name: "Dr. Retired" });
  consult = await createService(testDb, biz.id, { name: "Consultation", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true });
  phoneOnly = await createService(testDb, biz.id, { name: "Procedure", kind: "appointment", durationMinutes: 30, bookableOnline: false, active: true });
  const onlyRetired = await createService(testDb, biz.id, { name: "Old Service", kind: "appointment", durationMinutes: 30, bookableOnline: true, active: true });
  await createService(testDb, biz.id, { name: "Yoga", kind: "class", durationMinutes: 60, defaultCapacity: 10, bookableOnline: false, active: true });
  await setResourceServices(testDb, biz.id, doctor.id, [consult.id, phoneOnly.id]);
  await setResourceServices(testDb, biz.id, retired.id, [onlyRetired.id]);
  await updateResource(testDb, biz.id, retired.id, { name: "Dr. Retired", active: false });
  await setWorkingHours(testDb, biz.id, doctor.id, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "10:00", end: "14:00" })));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const book = (overrides: Partial<Parameters<typeof createOnlineBooking>[1]> = {}, deps = {}) =>
  createOnlineBooking(
    testDb,
    {
      businessId: biz.id,
      customer: { name: "Online Customer", phone: "0300-1112223" },
      items: [{ serviceId: consult.id }],
      startsAt: pkt(TOMORROW, "10:00"),
      formToken: ticket(),
      ip: "203.0.113.5",
      now: NOW,
      ...overrides,
    },
    deps,
  );

async function expectCode(p: Promise<unknown>, code: BookingErrorCode, msg?: RegExp) {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(BookingError);
  expect((err as BookingError).code).toBe(code);
  if (msg) expect((err as Error).message).toMatch(msg);
}

// ===========================================================================
describe("what customers can see", () => {
  it("finds a business by its link, and rejects odd links", async () => {
    expect((await findBusinessBySlug(testDb, biz.slug))?.id).toBe(biz.id);
    expect(await findBusinessBySlug(testDb, "no-such-place")).toBeNull();
    expect(await findBusinessBySlug(testDb, "../etc/passwd")).toBeNull();
    expect(await findBusinessBySlug(testDb, "UPPER")).toBeNull();
  });

  it("lists only online appointment services that an active staff member does", async () => {
    const catalog = await getPublicCatalog(testDb, biz.id);
    expect(catalog.services.map((s) => s.name)).toEqual(["Consultation"]); // not phone-only, not the class, not "Old Service"
    expect(catalog.resources.map((r) => r.name)).toEqual(["Dr. Online"]); // the retired doctor is hidden
    expect(catalog.hasPhoneOnlyClasses).toBe(true);
  });

  it("only offers times after the minimum notice (online rules)", async () => {
    const today = "2026-12-01";
    const slots = await getPublicSlots(testDb, { businessId: biz.id, items: [{ serviceId: consult.id }], date: today, ip: "1.1.1.1", now: pkt(today, "10:20") });
    // default notice is 60 minutes -> 11:20 -> first 15-minute slot is 11:30
    expect(slots[0].startsAt).toEqual(pkt(today, "11:30"));
  });

  it("rate-limits slot lookups per IP address", async () => {
    const original = LIMITS.slotLookupsPerIpPer10Min;
    LIMITS.slotLookupsPerIpPer10Min = 2;
    try {
      const q = { businessId: biz.id, items: [{ serviceId: consult.id }], date: TOMORROW, ip: "9.9.9.9", now: NOW };
      await getPublicSlots(testDb, q);
      await getPublicSlots(testDb, q);
      await expectCode(getPublicSlots(testDb, q), "RATE_LIMITED");
      // another visitor is not affected
      await expect(getPublicSlots(testDb, { ...q, ip: "8.8.8.8" })).resolves.toBeTruthy();
    } finally {
      LIMITS.slotLookupsPerIpPer10Min = original;
    }
  });
});

// ===========================================================================
describe("form ticket (anti-bot timing check)", () => {
  it("accepts a ticket a few seconds old", () => {
    expect(checkFormToken(issueFormToken(new Date(NOW.getTime() - 5000)), NOW)).toEqual({ ok: true });
  });
  it("rejects a form sent faster than a human could", () => {
    expect(checkFormToken(issueFormToken(new Date(NOW.getTime() - 500)), NOW)).toEqual({ ok: false, reason: "too_fast" });
  });
  it("rejects an old ticket", () => {
    expect(checkFormToken(issueFormToken(new Date(NOW.getTime() - 13 * 3600_000)), NOW)).toEqual({ ok: false, reason: "expired" });
  });
  it("rejects forged or broken tickets", () => {
    const [ts] = ticket().split(".");
    expect(checkFormToken(`${ts}.forgedsignature`, NOW).ok).toBe(false);
    expect(checkFormToken(`${Number(ts) - 60_000}.${ticket().split(".")[1]}`, NOW).ok).toBe(false); // changed time
    expect(checkFormToken(issueFormToken(new Date(NOW.getTime() - 10_000), "another-secret-1234"), NOW).ok).toBe(false);
    expect(checkFormToken("garbage", NOW).ok).toBe(false);
    expect(checkFormToken(undefined, NOW).ok).toBe(false);
  });
});

// ===========================================================================
describe("createOnlineBooking", () => {
  it("books online through the normal engine", async () => {
    const { booking, customer } = await book();
    expect(booking.source).toBe("online");
    expect(customer.phone).toBe("+923001112223");
  });

  it("rejects bots: honeypot filled, sent too fast, or no/forged ticket", async () => {
    await expectCode(book({ honeypot: "http://spam.example" }), "BOT_CHECK_FAILED");
    await expectCode(book({ formToken: issueFormToken(new Date(NOW.getTime() - 1000)) }), "BOT_CHECK_FAILED", /very quick/);
    await expectCode(book({ formToken: "" }), "BOT_CHECK_FAILED");
    await expectCode(book({ formToken: issueFormToken(new Date(NOW.getTime() - 20 * 3600_000)) }), "BOT_CHECK_FAILED", /refresh/);
  });

  it("applies the online rules: minimum notice and phone-only services", async () => {
    await expectCode(book({ startsAt: pkt("2026-12-01", "08:30") }), "TOO_SOON");
    await expectCode(book({ items: [{ serviceId: phoneOnly.id }] }), "SERVICE_NOT_AVAILABLE");
  });

  it("rejects invalid phone numbers", async () => {
    await expectCode(book({ customer: { name: "Bot", phone: "12345" } }), "INVALID_PHONE");
  });

  it("limits booking attempts per IP address (10 per hour)", async () => {
    for (let i = 0; i < LIMITS.bookingAttemptsPerIpPerHour; i++) {
      // failing attempts (too soon) still count towards the limit
      await expectCode(book({ startsAt: pkt("2026-12-01", "08:30"), customer: { name: "X", phone: `0300-555000${i}` } }), "TOO_SOON");
    }
    await expectCode(book(), "RATE_LIMITED", /Too many attempts/);
    await expect(book({ ip: "198.51.100.7" })).resolves.toBeTruthy(); // a different visitor is fine
  });

  it("allows at most 3 upcoming online bookings per phone number", async () => {
    await book({ startsAt: pkt(TOMORROW, "10:00") });
    await book({ startsAt: pkt(TOMORROW, "11:00"), ip: "10.0.0.2" });
    await book({ startsAt: pkt(TOMORROW, "12:00"), ip: "10.0.0.3" });
    await expectCode(book({ startsAt: pkt(TOMORROW, "13:00"), ip: "10.0.0.4" }), "RATE_LIMITED", /already have 3 upcoming/);
  });

  it("limits attempts per phone number per day", async () => {
    for (let i = 0; i < LIMITS.bookingAttemptsPerPhonePerDay; i++) {
      await expectCode(book({ startsAt: pkt("2026-12-01", "08:30"), ip: `10.1.0.${i}` }), "TOO_SOON");
    }
    await expectCode(book({ ip: "10.1.1.1" }), "RATE_LIMITED", /this number today/);
  });
});

// ===========================================================================
describe("optional Cloudflare Turnstile", () => {
  const fakeCloudflare = (success: boolean) => vi.fn(async () => new Response(JSON.stringify({ success }))) as unknown as typeof fetch;

  it("is skipped when not configured", async () => {
    const fetchImpl = fakeCloudflare(false);
    await expect(book({}, { fetchImpl })).resolves.toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("when configured, requires a valid human-check token", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret-key");
    await expectCode(book({}, { fetchImpl: fakeCloudflare(true) }), "BOT_CHECK_FAILED", /human/); // no token sent
    await expectCode(book({ turnstileToken: "tok" }, { fetchImpl: fakeCloudflare(false) }), "BOT_CHECK_FAILED");
    const ok = fakeCloudflare(true);
    await expect(book({ turnstileToken: "tok" }, { fetchImpl: ok })).resolves.toBeTruthy();
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("refuses (fails closed) if Cloudflare can't be reached", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret-key");
    const broken = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expectCode(book({ turnstileToken: "tok" }, { fetchImpl: broken }), "BOT_CHECK_FAILED");
    spy.mockRestore();
  });
});
