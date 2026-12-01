/** Check-ins: search, warnings for expired/overdue members, one per day, undo, history. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteCustomerData } from "@/lib/customers/delete-data";
import { checkIns } from "@/lib/db/schema";
import { checkIn, checkInHistory, searchForCheckIn, todaysCheckIns, undoCheckIn } from "@/lib/members/checkins";
import { addMember, listPlans } from "@/lib/members/memberships";
import { recordPayment } from "@/lib/members/payments";
import { makeBusinessWithoutTax } from "./helpers/fixtures";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-11-29T02:30:00Z"); // 29 Nov 2026, 7:30 AM in Karachi
const at = (iso: string) => new Date(iso);

async function setup() {
  const business = await makeBusinessWithoutTax();
  const monthly = (await listPlans(testDb, business.id)).find((p) => p.name === "Monthly")!;
  const join = async (name: string, phone: string, opts: { paid?: number; now?: Date } = {}) => {
    const { member } = await addMember(testDb, { businessId: business.id, name, phone });
    if (opts.paid !== undefined) {
      await recordPayment(testDb, { businessId: business.id, customerId: member.id, amountPkr: opts.paid, method: "cash", renewPlanId: monthly.id, now: opts.now ?? NOW });
    }
    return member;
  };
  return { business, monthly, join };
}

describe("checking in", () => {
  it("a paid-up member checks in with no warning", async () => {
    const { business, join } = await setup();
    const m = await join("Bilal Khan", "03001234567", { paid: 5000 });
    const r = await checkIn(testDb, business, m.id, NOW);
    expect(r).toMatchObject({ already: false, warning: null, member: { name: "Bilal Khan" } });
    expect(r.checkIn).toMatchObject({ checkinDate: "2026-11-29", memberState: "active", feeState: "paid" });
  });

  it("an expired member is still checked in, with a red 'expired' warning saved for reports", async () => {
    const { business, join } = await setup();
    const m = await join("Sana", "03011111111", { paid: 5000, now: at("2026-10-01T05:00:00Z") }); // ended 31 Oct
    const r = await checkIn(testDb, business, m.id, NOW);
    expect(r.warning).toBe("expired");
    expect(r.checkIn).toMatchObject({ memberState: "expired", feeState: "overdue" });
  });

  it("warns about no membership, overdue and due fees", async () => {
    const { business, join } = await setup();
    const none = await join("Ali", "03022222222");
    const unpaid = await join("Usman", "03033333333", { paid: 0, now: at("2026-11-20T05:00:00Z") });
    const fresh = await join("Zara", "03044444444", { paid: 2000 });
    expect((await checkIn(testDb, business, none.id, NOW)).warning).toBe("no_membership");
    expect((await checkIn(testDb, business, unpaid.id, NOW)).warning).toBe("overdue");
    expect((await checkIn(testDb, business, fresh.id, NOW)).warning).toBe("due");
  });

  it("only once per day: a second tap (or two at once) doesn't count twice", async () => {
    const { business, join } = await setup();
    const m = await join("Bilal", "03001234567", { paid: 5000 });
    const [a, b] = await Promise.all([checkIn(testDb, business, m.id, NOW), checkIn(testDb, business, m.id, NOW)]);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    const later = await checkIn(testDb, business, m.id, at("2026-11-29T13:00:00Z")); // 6 PM same day
    expect(later.already).toBe(true);
    expect(later.checkIn.checkedInAt).toEqual(NOW); // shows the first time
    expect(await testDb.select().from(checkIns).where(eq(checkIns.customerId, m.id))).toHaveLength(1);
    // The next day is a new check-in.
    expect((await checkIn(testDb, business, m.id, at("2026-11-30T02:00:00Z"))).already).toBe(false);
  });

  it("uses the Pakistan date: 1 AM on the 30th in Karachi is the 30th, though UTC is still the 29th", async () => {
    const { business, join } = await setup();
    const m = await join("Night Owl", "03055555555", { paid: 5000 });
    const r = await checkIn(testDb, business, m.id, at("2026-11-29T20:00:00Z"));
    expect(r.checkIn.checkinDate).toBe("2026-11-30");
  });

  it("refuses other gyms' members and deleted members", async () => {
    const a = await setup();
    const b = await setup();
    const m = await a.join("Bilal", "03001234567");
    await expect(checkIn(testDb, b.business, m.id, NOW)).rejects.toThrow(/not found/);
    await deleteCustomerData(testDb, a.business.id, m.id, NOW);
    await expect(checkIn(testDb, a.business, m.id, NOW)).rejects.toThrow(/not found/);
  });
});

describe("undo", () => {
  it("removes today's check-in, but not an older one or another gym's", async () => {
    const a = await setup();
    const b = await setup();
    const m = await a.join("Bilal", "03001234567");
    const yesterday = await checkIn(testDb, a.business, m.id, at("2026-11-28T05:00:00Z"));
    const today = await checkIn(testDb, a.business, m.id, NOW);
    await expect(undoCheckIn(testDb, b.business, today.checkIn.id, NOW)).rejects.toThrow(/Only today's/);
    await expect(undoCheckIn(testDb, a.business, yesterday.checkIn.id, NOW)).rejects.toThrow(/Only today's/);
    await undoCheckIn(testDb, a.business, today.checkIn.id, NOW);
    expect((await checkIn(testDb, a.business, m.id, NOW)).already).toBe(false); // can check in again
  });
});

describe("search and lists", () => {
  it("finds members by phone or name and shows who is already in", async () => {
    const { business, join } = await setup();
    const bilal = await join("Bilal Khan", "03001234567", { paid: 5000 });
    await join("Bushra Ali", "03217654321");
    await checkIn(testDb, business, bilal.id, NOW);

    const byPhone = await searchForCheckIn(testDb, business, "0300 1234", NOW);
    expect(byPhone.map((r) => r.name)).toEqual(["Bilal Khan"]);
    expect(byPhone[0].checkedInToday).not.toBeNull();

    const byName = await searchForCheckIn(testDb, business, "bu", NOW);
    expect(byName).toMatchObject([{ name: "Bushra Ali", warning: "no_membership", checkedInToday: null }]);
    expect(await searchForCheckIn(testDb, business, "b", NOW)).toEqual([]); // too short
  });

  it("lists today's check-ins newest first, and a member's history", async () => {
    const { business, join } = await setup();
    const a = await join("Early Bird", "03001111111");
    const b = await join("Late Riser", "03002222222");
    await checkIn(testDb, business, a.id, at("2026-11-29T01:00:00Z"));
    await checkIn(testDb, business, b.id, at("2026-11-29T04:00:00Z"));
    expect((await todaysCheckIns(testDb, business, NOW)).map((r) => r.name)).toEqual(["Late Riser", "Early Bird"]);

    for (const day of ["2026-10-01", "2026-11-10", "2026-11-20"]) await checkIn(testDb, business, a.id, at(`${day}T05:00:00Z`));
    const history = await checkInHistory(testDb, business, a.id, NOW);
    expect(history).toMatchObject({ total: 4, last30: 3 });
    expect(history.recent.map((c) => c.checkinDate)).toEqual(["2026-11-29", "2026-11-20", "2026-11-10", "2026-10-01"]);
  });
});
