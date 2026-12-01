/** Tax, saved discounts and couple/group plans against a real database. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { businesses, memberships } from "@/lib/db/schema";
import {
  addMember,
  cancelMembership,
  createPlan,
  listMembers,
  listPlans,
  membershipsOf,
  renewMembership,
  setMemberDiscount,
  setTaxRate,
  updatePlan,
} from "@/lib/members/memberships";
import { getReceipt, memberFees, recordPayment } from "@/lib/members/payments";
import { makeBusiness } from "./helpers/fixtures";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-11-29T10:00:00Z"); // 29 Nov 2026, 3 PM in Karachi

async function setup() {
  const business = await makeBusiness();
  const monthly = (await listPlans(testDb, business.id)).find((p) => p.name === "Monthly")!;
  const join = async (name: string, phone: string) => (await addMember(testDb, { businessId: business.id, name, phone })).member;
  const bilal = await join("Bilal Khan", "03001234567");
  return { business, monthly, join, bilal };
}

describe("tax", () => {
  it("a new gym charges 16% on top of the plan fee", async () => {
    const { business, monthly, bilal } = await setup();
    expect(business.taxRateBp).toBe(1600);
    const m = await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW });
    expect(m).toMatchObject({ listPricePkr: 5000, discountPkr: 0, taxRateBp: 1600, taxPkr: 800, pricePkr: 5800 });
    expect(await memberFees(testDb, business, bilal.id, NOW)).toMatchObject({ state: "due", totalPkr: 5800 });
  });

  it("changing the rate only affects future sales", async () => {
    const { business, monthly, bilal } = await setup();
    const before = await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW });
    expect(await setTaxRate(testDb, business.id, "17.5")).toBe(1750);
    const after = await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW });
    expect(after).toMatchObject({ taxRateBp: 1750, taxPkr: 875, pricePkr: 5875 });
    const [old] = await testDb.select().from(memberships).where(eq(memberships.id, before.id));
    expect(old).toMatchObject({ taxRateBp: 1600, pricePkr: 5800 });
    await setTaxRate(testDb, business.id, "0");
    expect((await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW })).pricePkr).toBe(5000);
  });

  it("the database refuses a price that doesn't add up, or a silly tax rate", async () => {
    const { business, monthly, bilal } = await setup();
    const m = await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW });
    await expect(testDb.update(memberships).set({ pricePkr: 1 }).where(eq(memberships.id, m.id))).rejects.toThrow();
    await expect(testDb.update(businesses).set({ taxRateBp: 20000 }).where(eq(businesses.id, business.id))).rejects.toThrow();
  });
});

describe("saved discounts", () => {
  it("are used automatically at renewal, before tax, and noted on the membership", async () => {
    const { business, monthly, bilal } = await setup();
    await setMemberDiscount(testDb, business.id, bilal.id, { kind: "percent", value: 10, reason: "friend of owner" });
    const m = await renewMembership(testDb, { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW });
    expect(m).toMatchObject({ listPricePkr: 5000, discountPkr: 500, taxPkr: 720, pricePkr: 5220, discountNote: "10% off – friend of owner" });
  });

  it("staff can change it for one sale, or give none this time", async () => {
    const { business, monthly, bilal } = await setup();
    await setMemberDiscount(testDb, business.id, bilal.id, { kind: "percent", value: 10 });
    const base = { businessId: business.id, customerId: bilal.id, planId: monthly.id, now: NOW };
    expect((await renewMembership(testDb, { ...base, discount: { kind: "amount", value: 1000 } })).discountPkr).toBe(1000);
    expect((await renewMembership(testDb, { ...base, discount: null })).discountPkr).toBe(0);
    await expect(renewMembership(testDb, { ...base, discount: { kind: "percent", value: 150 } })).rejects.toThrow(/1 to 100/);
  });

  it("can be removed, and are checked", async () => {
    const { business, bilal } = await setup();
    await setMemberDiscount(testDb, business.id, bilal.id, { kind: "amount", value: 1000, reason: "staff family" });
    const cleared = await setMemberDiscount(testDb, business.id, bilal.id, null);
    expect(cleared).toMatchObject({ discountKind: null, discountValue: null, discountReason: null });
    await expect(setMemberDiscount(testDb, business.id, bilal.id, { kind: "percent", value: 0 })).rejects.toThrow(/1 to 100/);
    await expect(setMemberDiscount(testDb, business.id, bilal.id, { kind: "percent", value: 5, reason: "x".repeat(81) })).rejects.toThrow(/too long/);
    const other = await makeBusiness();
    await expect(setMemberDiscount(testDb, other.id, bilal.id, { kind: "percent", value: 5 })).rejects.toThrow(/not found/);
  });

  it("are shown on the receipt with the tax", async () => {
    const { business, monthly, bilal } = await setup();
    await setMemberDiscount(testDb, business.id, bilal.id, { kind: "percent", value: 10, reason: "friend" });
    const { payment } = await recordPayment(testDb, { businessId: business.id, customerId: bilal.id, amountPkr: 5220, method: "cash", renewPlanId: monthly.id, now: NOW });
    const r = await getReceipt(testDb, business.id, payment!.id);
    expect(r!.membership).toMatchObject({ listPricePkr: 5000, discountPkr: 500, discountNote: "10% off – friend", taxPkr: 720, pricePkr: 5220 });
    expect(r!.balanceAfterPkr).toBe(0);
  });
});

describe("couple / group plans", () => {
  async function couplePlan(businessId: string) {
    return createPlan(testDb, businessId, { name: "Couple Monthly", durationMonths: 1, pricePkr: 8000, people: 2 });
  }

  it("one sale, one price: both people get a membership, the payer holds the bill", async () => {
    const { business, bilal } = await setup();
    const plan = await couplePlan(business.id);
    const { payment, membership, partners } = await recordPayment(testDb, {
      businessId: business.id,
      customerId: bilal.id,
      amountPkr: 9280, // 8,000 + 16%
      method: "cash",
      renewPlanId: plan.id,
      partners: [{ name: "Sana Khan", phone: "0301 7654321" }],
      now: NOW,
    });
    expect(membership).toMatchObject({ pricePkr: 9280, startsOn: "2026-11-29", endsOn: "2026-12-28" });
    expect(partners).toHaveLength(1);
    expect(partners[0]).toMatchObject({ pricePkr: 0, listPricePkr: 0, groupId: membership!.groupId, startsOn: "2026-11-29" });
    expect(membership!.groupId).not.toBeNull();
    expect(payment!.membershipId).toBe(membership!.id);

    // Both are active and paid up; the partner owes nothing (no double counting).
    const rows = await listMembers(testDb, business, { now: NOW });
    expect(rows.map((r) => [r.name, r.status.state, r.fee.state])).toEqual([
      ["Bilal Khan", "active", "paid"],
      ["Sana Khan", "active", "paid"],
    ]);
    const receipt = await getReceipt(testDb, business.id, payment!.id);
    expect(receipt!.coversNames).toEqual(["Bilal Khan", "Sana Khan"]);
  });

  it("if unpaid, only the payer owes; the partner's own renewal isn't counted twice", async () => {
    const { business, bilal } = await setup();
    const plan = await couplePlan(business.id);
    const { partners } = await recordPayment(testDb, {
      businessId: business.id,
      customerId: bilal.id,
      amountPkr: 0,
      method: "cash",
      renewPlanId: plan.id,
      partners: [{ name: "Sana", phone: "03017654321" }],
      now: NOW,
    });
    expect(await memberFees(testDb, business, bilal.id, NOW)).toMatchObject({ totalPkr: 9280 });
    expect(await memberFees(testDb, business, partners[0].customerId, NOW)).toMatchObject({ state: "paid", totalPkr: 0 });
    // After it ends, only the payer is asked for the renewal fee.
    const later = new Date("2027-01-02T10:00:00Z");
    expect((await memberFees(testDb, business, partners[0].customerId, later)).totalPkr).toBe(0);
  });

  it("uses an existing member by phone, and each continues from their own end date", async () => {
    const { business, monthly, join, bilal } = await setup();
    const sana = await join("Sana", "03017654321");
    // Sana is still active on her own plan until 28 Dec.
    await renewMembership(testDb, { businessId: business.id, customerId: sana.id, planId: monthly.id, now: NOW, discount: null });
    const plan = await couplePlan(business.id);
    const { partners } = await recordPayment(testDb, {
      businessId: business.id,
      customerId: bilal.id,
      amountPkr: 9280,
      method: "cash",
      renewPlanId: plan.id,
      partners: [{ name: "Sana", phone: "+92 301 7654321" }],
      now: NOW,
    });
    expect(partners[0]).toMatchObject({ customerId: sana.id, startsOn: "2026-12-29", endsOn: "2027-01-28" });
  });

  it("needs exactly the right people, all different", async () => {
    const { business, bilal } = await setup();
    const plan = await couplePlan(business.id);
    const pay = (partners: { name: string; phone: string }[]) =>
      recordPayment(testDb, { businessId: business.id, customerId: bilal.id, amountPkr: 0, method: "cash", renewPlanId: plan.id, partners, now: NOW });
    await expect(pay([])).rejects.toThrow(/covers 2 people – add the other person/);
    await expect(pay([{ name: "Bilal again", phone: "0300-1234567" }])).rejects.toThrow(/must be different/);
    await expect(pay([{ name: "Ali", phone: "03011111111" }, { name: "Bano", phone: "03022222222" }])).rejects.toThrow(/covers 2 people/);
    // Nothing half-saved after a refusal.
    expect(await membershipsOf(testDb, business.id, bilal.id)).toHaveLength(0);
  });

  it("cancelling a shared sale cancels it for everyone on it", async () => {
    const { business, bilal } = await setup();
    const plan = await couplePlan(business.id);
    const { membership, partners } = await recordPayment(testDb, {
      businessId: business.id,
      customerId: bilal.id,
      amountPkr: 0,
      method: "cash",
      renewPlanId: plan.id,
      partners: [{ name: "Sana", phone: "03017654321" }],
      now: NOW,
    });
    await cancelMembership(testDb, business.id, membership!.id, NOW);
    const [partnerRow] = await membershipsOf(testDb, business.id, partners[0].customerId);
    expect(partnerRow.status).toBe("cancelled");
  });

  it("plans can cover 1–10 people", async () => {
    const { business } = await setup();
    const plan = await couplePlan(business.id);
    expect(plan.people).toBe(2);
    await expect(createPlan(testDb, business.id, { name: "Party", durationMonths: 1, pricePkr: 1, people: 11 })).rejects.toThrow(/1 to 10 people/);
    await expect(updatePlan(testDb, business.id, plan.id, { name: "Couple", durationMonths: 1, pricePkr: 1, people: 0 })).rejects.toThrow(/1 to 10 people/);
  });
});
