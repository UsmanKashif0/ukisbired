/**
 * Tests for the rules the DATABASE enforces by itself (the last line of
 * defence, even if the app code had a bug).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "@/lib/auth/password";
import {
  adminUsers,
  businesses,
  customers,
  messageTemplates,
  reminderRules,
  scheduledMessages,
} from "@/lib/db/schema";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import {
  insertBooking,
  makeBusiness,
  makeCustomer,
  makeResource,
  makeService,
} from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const at = (iso: string) => new Date(iso);

/** Postgres puts the error code on the original error; Drizzle may wrap it. */
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}

async function setup() {
  const business = await makeBusiness();
  const doctor = await makeResource(business.id);
  const service = await makeService(business.id);
  const customer = await makeCustomer(business.id);
  const base = { businessId: business.id, customerId: customer.id, serviceId: service.id };
  return { business, doctor, service, customer, base };
}

describe("double-booking protection (database rule)", () => {
  it("rejects an overlapping booking for the same resource", async () => {
    const { doctor, base } = await setup();
    const slot = { startsAt: at("2026-12-01T05:00:00Z"), endsAt: at("2026-12-01T05:30:00Z") };
    await insertBooking(testDb, { ...base, ...slot, resourceId: doctor.id });

    const second = insertBooking(testDb, {
      ...base,
      resourceId: doctor.id,
      startsAt: at("2026-12-01T05:15:00Z"),
      endsAt: at("2026-12-01T05:45:00Z"),
    });
    await expect(second).rejects.toSatisfy((err) => pgCode(err) === "23P01");
  });

  it("allows back-to-back bookings (10:00-10:30 then 10:30-11:00)", async () => {
    const { doctor, base } = await setup();
    await insertBooking(testDb, {
      ...base,
      resourceId: doctor.id,
      startsAt: at("2026-12-01T05:00:00Z"),
      endsAt: at("2026-12-01T05:30:00Z"),
    });
    await expect(
      insertBooking(testDb, {
        ...base,
        resourceId: doctor.id,
        startsAt: at("2026-12-01T05:30:00Z"),
        endsAt: at("2026-12-01T06:00:00Z"),
      }),
    ).resolves.toBeTruthy();
  });

  it("allows the same time with a different resource", async () => {
    const { business, doctor, base } = await setup();
    const otherDoctor = await makeResource(business.id, "Dr. Other");
    const slot = { startsAt: at("2026-12-01T05:00:00Z"), endsAt: at("2026-12-01T05:30:00Z") };
    await insertBooking(testDb, { ...base, ...slot, resourceId: doctor.id });
    await expect(
      insertBooking(testDb, { ...base, ...slot, resourceId: otherDoctor.id }),
    ).resolves.toBeTruthy();
  });

  it("ignores cancelled bookings (blocks_time = false), so the slot can be rebooked", async () => {
    const { doctor, base } = await setup();
    const slot = { startsAt: at("2026-12-01T05:00:00Z"), endsAt: at("2026-12-01T05:30:00Z") };
    await insertBooking(testDb, { ...base, ...slot, resourceId: doctor.id, blocksTime: false });
    await expect(
      insertBooking(testDb, { ...base, ...slot, resourceId: doctor.id }),
    ).resolves.toBeTruthy();
  });

  it("two people booking the same slot AT THE SAME MOMENT: exactly one wins", async () => {
    const { doctor, base } = await setup();
    const slot = { startsAt: at("2026-12-01T05:00:00Z"), endsAt: at("2026-12-01T05:30:00Z") };

    // Two separate database transactions running at the same time.
    const attempts = await Promise.allSettled(
      [1, 2, 3, 4, 5].map(() =>
        testDb.transaction((tx) => insertBooking(tx, { ...base, ...slot, resourceId: doctor.id })),
      ),
    );

    const won = attempts.filter((a) => a.status === "fulfilled");
    const lost = attempts.filter((a) => a.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(4);
    // Losers are rejected with "overlap" (23P01) or, if they collided at the
    // exact same instant, "deadlock detected" (40P01). Either way: refused.
    for (const l of lost) expect(["23P01", "40P01"]).toContain(pgCode((l as PromiseRejectedResult).reason));
  });
});

describe("reminder de-duplication (database rule)", () => {
  it("can never store the same reminder twice for the same appointment time", async () => {
    const { business, doctor, base } = await setup();
    const booking = await insertBooking(testDb, {
      ...base,
      resourceId: doctor.id,
      startsAt: at("2026-12-01T05:00:00Z"),
      endsAt: at("2026-12-01T05:30:00Z"),
    });
    const row = {
      businessId: business.id,
      bookingId: booking.id,
      kind: "reminder" as const,
      templateKey: "reminder_soon",
      dedupeKey: "reminder:2h:2026-12-01T05:00:00.000Z",
      sendAt: at("2026-12-01T03:00:00Z"),
    };
    await testDb.insert(scheduledMessages).values(row);
    await expect(testDb.insert(scheduledMessages).values(row)).rejects.toSatisfy(
      (err) => pgCode(err) === "23505",
    );
  });
});

describe("customers", () => {
  it("allows one customer per phone number per business", async () => {
    const { business } = await setup(); // creates +923001234567
    await expect(makeCustomer(business.id, "+923001234567")).rejects.toSatisfy(
      (err) => pgCode(err) === "23505",
    );
  });

  it("lets two different businesses have the same customer phone", async () => {
    await setup();
    const other = await makeBusiness("salon");
    await expect(makeCustomer(other.id, "+923001234567")).resolves.toBeTruthy();
  });

  it("allows several deleted (anonymised) customers with no phone", async () => {
    const { business } = await setup();
    await testDb.update(customers).set({ phone: null }).where(eq(customers.businessId, business.id));
    await testDb.insert(customers).values({ businessId: business.id, name: "Deleted", phone: null });
    await testDb.insert(customers).values({ businessId: business.id, name: "Deleted", phone: null });
  });
});

describe("createBusinessWithDefaults", () => {
  it("creates the business, a hashed admin login, reminder rules and templates", async () => {
    const business = await makeBusiness("salon");
    const [admin] = await testDb.select().from(adminUsers).where(eq(adminUsers.businessId, business.id));
    expect(admin.passwordHash).not.toContain("password123");
    expect(await verifyPassword("password123", admin.passwordHash)).toBe(true);
    expect(await verifyPassword("wrong-password", admin.passwordHash)).toBe(false);

    const rules = await testDb.select().from(reminderRules).where(eq(reminderRules.businessId, business.id));
    expect(rules.map((r) => r.minutesBefore).sort((a, b) => a - b)).toEqual([120, 1440]);

    const templates = await testDb
      .select()
      .from(messageTemplates)
      .where(eq(messageTemplates.businessId, business.id));
    expect(templates.map((t) => t.key).sort()).toEqual([
      "booking_received",
      "reminder_day_before",
      "reminder_soon",
    ]);
  });

  it("deleting a business removes all of its data", async () => {
    const { business } = await setup();
    await testDb.delete(businesses).where(eq(businesses.id, business.id));
    const left = await testDb.select().from(customers).where(eq(customers.businessId, business.id));
    expect(left).toHaveLength(0);
  });

  it("rejects bad slugs", async () => {
    await expect(
      import("@/lib/business/setup").then(({ createBusinessWithDefaults }) =>
        createBusinessWithDefaults(testDb, {
          slug: "Bad Slug!",
          name: "Some Business",
          type: "gym",
          adminEmail: "x@example.test",
          adminPassword: "password123",
        }),
      ),
    ).rejects.toThrow(/link name/);
  });
});
