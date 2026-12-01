/** Members, plans and memberships against a real database. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { customers, membershipPlans, memberships } from "@/lib/db/schema";
import {
  addMember,
  cancelMembership,
  createPlan,
  listMembers,
  listPlans,
  memberCounts,
  membershipsOf,
  renewMembership,
  updatePlan,
} from "@/lib/members/memberships";
import { makeBusinessWithoutTax } from "./helpers/fixtures";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

// 29 Nov 2026, 3 PM in Karachi.
const NOW = new Date("2026-11-29T10:00:00Z");
const at = (date: string) => new Date(`${date}T10:00:00Z`);

async function setup() {
  const business = await makeBusinessWithoutTax();
  const plans = await listPlans(testDb, business.id);
  const monthly = plans.find((p) => p.name === "Monthly")!;
  const yearly = plans.find((p) => p.name === "Yearly")!;
  return { business, monthly, yearly };
}

describe("plans", () => {
  it("a new gym starts with Monthly, 3 Months and Yearly", async () => {
    const { business } = await setup();
    const plans = await listPlans(testDb, business.id);
    expect(plans.map((p) => [p.name, p.durationMonths, p.pricePkr])).toEqual([
      ["Monthly", 1, 5000],
      ["3 Months", 3, 14000],
      ["Yearly", 12, 50000],
    ]);
  });

  it("can add, edit and switch off plans, with friendly checks", async () => {
    const { business } = await setup();
    const q = await createPlan(testDb, business.id, { name: " Quarterly ", durationMonths: 3, pricePkr: 14000 });
    expect(q).toMatchObject({ name: "Quarterly", sortOrder: 3, active: true });
    await updatePlan(testDb, business.id, q.id, { name: "Quarterly", durationMonths: 3, pricePkr: 13500, active: false });
    expect((await listPlans(testDb, business.id, { activeOnly: true })).map((p) => p.name)).toEqual(["Monthly", "3 Months", "Yearly"]);

    await expect(createPlan(testDb, business.id, { name: "X", durationMonths: 1, pricePkr: 1 })).rejects.toThrow(/2–60 characters/);
    await expect(createPlan(testDb, business.id, { name: "Forever", durationMonths: 99, pricePkr: 1 })).rejects.toThrow(/1 to 24 months/);
    await expect(createPlan(testDb, business.id, { name: "Odd", durationMonths: 1, pricePkr: 10.5 })).rejects.toThrow(/whole number/);
  });

  it("can't edit another gym's plan", async () => {
    const a = await setup();
    const b = await setup();
    await expect(updatePlan(testDb, b.business.id, a.monthly.id, { name: "Hacked", durationMonths: 1, pricePkr: 0 })).rejects.toThrow(/not found/);
  });
});

describe("adding members and renewing", () => {
  it("adds a member with a first membership starting today", async () => {
    const { business, monthly } = await setup();
    const { member, membership } = await addMember(testDb, {
      businessId: business.id,
      name: "Bilal Khan",
      phone: "0300 1234567",
      planId: monthly.id,
      now: NOW,
    });
    expect(member.phone).toBe("+923001234567");
    expect(membership).toMatchObject({ planName: "Monthly", pricePkr: 5000, startsOn: "2026-11-29", endsOn: "2026-12-28" });
  });

  it("the same phone number is the same member (no duplicate)", async () => {
    const { business } = await setup();
    await addMember(testDb, { businessId: business.id, name: "Bilal", phone: "03001234567" });
    await addMember(testDb, { businessId: business.id, name: "Bilal Khan", phone: "+92 300 1234567" });
    const rows = await testDb.select().from(customers).where(eq(customers.businessId, business.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Bilal Khan");
  });

  it("renewing while still active carries on from the end date (no lost days)", async () => {
    const { business, monthly, yearly } = await setup();
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: NOW });
    // Renews 3 days early, and asks for a start date – which is ignored while active.
    const next = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: yearly.id, startOn: "2026-12-01", now: at("2026-12-25") });
    expect(next).toMatchObject({ startsOn: "2026-12-29", endsOn: "2027-12-28", planName: "Yearly", pricePkr: 50000 });
  });

  it("renewing on the last day still continues; the day after starts fresh", async () => {
    const { business, monthly } = await setup();
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: NOW });
    const onLastDay = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, now: at("2026-12-28") });
    expect(onLastDay.startsOn).toBe("2026-12-29");

    const late = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, now: at("2027-02-10") });
    expect(late).toMatchObject({ startsOn: "2027-02-10", endsOn: "2027-03-09" });
  });

  it("an expired member can be renewed from an earlier date (paid late), but not a future one", async () => {
    const { business, monthly } = await setup();
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111" });
    const back = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, startOn: "2026-11-20", now: NOW });
    expect(back.startsOn).toBe("2026-11-20");

    const other = (await addMember(testDb, { businessId: business.id, name: "Ali", phone: "03022222222" })).member;
    await expect(renewMembership(testDb, { businessId: business.id, customerId: other.id, planId: monthly.id, startOn: "2026-12-05", now: NOW })).rejects.toThrow(/future/);
    await expect(renewMembership(testDb, { businessId: business.id, customerId: other.id, planId: monthly.id, startOn: "2026-10-01", now: NOW })).rejects.toThrow(/month in the past/);
  });

  it("a backdated renewal can't overlap the last membership (nobody pays twice for a day)", async () => {
    const { business, monthly } = await setup();
    // Membership 30 Oct – 29 Nov; renewing on 2 Dec, backdated to 25 Nov, would overlap.
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: at("2026-10-30") });
    await expect(
      renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, startOn: "2026-11-25", now: at("2026-12-02") }),
    ).rejects.toThrow(/ran until 29 Nov 2026, so the new one must start after that/);
    const ok = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, startOn: "2026-11-30", now: at("2026-12-02") });
    expect(ok.startsOn).toBe("2026-11-30");
  });

  it("copies the price at the time of sale, so later price changes don't rewrite history", async () => {
    const { business, monthly } = await setup();
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: NOW });
    await testDb.update(membershipPlans).set({ pricePkr: 6000, name: "Monthly (new)" }).where(eq(membershipPlans.id, monthly.id));
    const [first] = await membershipsOf(testDb, business.id, member.id);
    expect(first).toMatchObject({ pricePkr: 5000, planName: "Monthly" });
  });

  it("refuses switched-off plans and other gyms' plans or members", async () => {
    const a = await setup();
    const b = await setup();
    const { member } = await addMember(testDb, { businessId: a.business.id, name: "Sana", phone: "03011111111" });
    await expect(renewMembership(testDb, { businessId: a.business.id, customerId: member.id, planId: b.monthly.id })).rejects.toThrow(/Plan not found/);
    await expect(renewMembership(testDb, { businessId: b.business.id, customerId: member.id, planId: b.monthly.id })).rejects.toThrow(/Member not found/);
    await updatePlan(testDb, a.business.id, a.monthly.id, { name: "Monthly", durationMonths: 1, pricePkr: 5000, active: false });
    await expect(renewMembership(testDb, { businessId: a.business.id, customerId: member.id, planId: a.monthly.id })).rejects.toThrow(/switched off/);
  });

  it("two renewals at the same moment don't overlap", async () => {
    const { business, monthly } = await setup();
    const { member } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: NOW });
    const input = { businessId: business.id, customerId: member.id, planId: monthly.id, now: NOW };
    const results = await Promise.all([renewMembership(testDb, input), renewMembership(testDb, input)]);
    expect(results.map((r) => r.startsOn).sort()).toEqual(["2026-12-29", "2027-01-29"]);
  });

  it("cancelling a period (entered by mistake) removes it from the status", async () => {
    const { business, monthly } = await setup();
    const { member, membership } = await addMember(testDb, { businessId: business.id, name: "Sana", phone: "03011111111", planId: monthly.id, now: NOW });
    await cancelMembership(testDb, business.id, membership!.id, NOW);
    await expect(cancelMembership(testDb, business.id, membership!.id, NOW)).rejects.toThrow(/already cancelled/);
    const [row] = await listMembers(testDb, business, { now: NOW });
    expect(row.status.state).toBe("none");
    // Renewing afterwards starts fresh today, not after the cancelled period.
    const again = await renewMembership(testDb, { businessId: business.id, customerId: member.id, planId: monthly.id, now: NOW });
    expect(again.startsOn).toBe("2026-11-29");
  });
});

describe("listing members", () => {
  it("filters by status and searches by name or phone", async () => {
    const { business, monthly } = await setup();
    const add = (name: string, phone: string, planId?: string, now = NOW) => addMember(testDb, { businessId: business.id, name, phone, planId, now });
    await add("Ahmed Raza", "03001111111", monthly.id); // active
    await add("Ayesha Noor", "03002222222", monthly.id, at("2026-11-02")); // ends 1 Dec -> ending soon
    await add("Usman Tariq", "03003333333", monthly.id, at("2026-10-01")); // ended 31 Oct -> expired
    await add("Zara Ali", "03004444444"); // no membership

    const counts = await memberCounts(testDb, business, NOW);
    // Nobody has paid: Ayesha's month started 27 days ago and Usman also missed his renewal.
    expect(counts).toEqual({ active: 1, ending_soon: 1, expired: 1, none: 1, overdue: 2, overduePkr: 15000 });
    expect((await listMembers(testDb, business, { filter: "overdue", now: NOW })).map((r) => r.name)).toEqual(["Ayesha Noor", "Usman Tariq"]);

    expect((await listMembers(testDb, business, { filter: "expired", now: NOW })).map((r) => r.name)).toEqual(["Usman Tariq"]);
    expect((await listMembers(testDb, business, { query: "ay", now: NOW })).map((r) => r.name)).toEqual(["Ayesha Noor"]);
    expect((await listMembers(testDb, business, { query: "0300-3333", now: NOW })).map((r) => r.name)).toEqual(["Usman Tariq"]);
    expect((await listMembers(testDb, business, { query: "100%", now: NOW }))).toEqual([]);
    // "923" is just the country code + one digit: it must not match everyone.
    expect(await listMembers(testDb, business, { query: "923", now: NOW })).toEqual([]);
    expect((await listMembers(testDb, business, { query: "+92 300 444", now: NOW })).map((r) => r.name)).toEqual(["Zara Ali"]);
  });

  it("counts and filters every member in a big gym (no hidden cut-off)", async () => {
    const { business, monthly } = await setup();
    const people = Array.from({ length: 520 }, (_, i) => ({
      businessId: business.id,
      name: `Member ${String(i).padStart(3, "0")}`,
      phone: `+9230099${String(i).padStart(5, "0")}`,
    }));
    const inserted = await testDb.insert(customers).values(people).returning({ id: customers.id });
    // The last 20 by name have a current membership.
    await testDb.insert(memberships).values(
      inserted.slice(500).map((c) => ({
        businessId: business.id,
        customerId: c.id,
        planId: monthly.id,
        planName: "Monthly",
        startsOn: "2026-11-15",
        endsOn: "2026-12-14",
        pricePkr: 5000,
        listPricePkr: 5000,
      })),
    );
    expect(await memberCounts(testDb, business, NOW)).toEqual({ active: 20, ending_soon: 0, expired: 0, none: 500, overdue: 20, overduePkr: 100000 });
    expect(await listMembers(testDb, business, { filter: "active", now: NOW })).toHaveLength(20);
    expect(await listMembers(testDb, business, { filter: "none", limit: 50, now: NOW })).toHaveLength(50);
  });

  it("never shows another gym's members", async () => {
    const a = await setup();
    const b = await setup();
    await addMember(testDb, { businessId: a.business.id, name: "Sana", phone: "03011111111" });
    expect(await listMembers(testDb, b.business, { now: NOW })).toEqual([]);
  });
});
