/** Recording payments (with and without renewing), receipts, voiding, and fee status. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteCustomerData } from "@/lib/customers/delete-data";
import { payments } from "@/lib/db/schema";
import { addMember, cancelMembership, listMembers, listPlans, membershipsOf } from "@/lib/members/memberships";
import { getReceipt, memberFees, paymentsOf, recordPayment, voidPayment } from "@/lib/members/payments";
import { makeBusinessWithoutTax } from "./helpers/fixtures";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-11-29T10:00:00Z"); // 29 Nov 2026, 3 PM in Karachi
const at = (date: string) => new Date(`${date}T10:00:00Z`);

async function setup() {
  const business = await makeBusinessWithoutTax();
  const plans = await listPlans(testDb, business.id);
  const monthly = plans.find((p) => p.name === "Monthly")!;
  const yearly = plans.find((p) => p.name === "Yearly")!;
  const { member } = await addMember(testDb, { businessId: business.id, name: "Bilal Khan", phone: "03001234567" });
  const base = { businessId: business.id, customerId: member.id, now: NOW };
  return { business, monthly, yearly, member, base };
}

describe("renew + pay", () => {
  it("adds the membership and links the payment to it", async () => {
    const { business, monthly, base } = await setup();
    const { payment, membership } = await recordPayment(testDb, { ...base, amountPkr: 5000, method: "cash", renewPlanId: monthly.id });
    expect(membership).toMatchObject({ startsOn: "2026-11-29", endsOn: "2026-12-28" });
    expect(payment).toMatchObject({ amountPkr: 5000, method: "cash", paidOn: "2026-11-29", membershipId: membership!.id, receiptNo: 1 });
    expect((await memberFees(testDb, business, base.customerId, NOW)).state).toBe("paid");
  });

  it("renew now, pay later (amount 0) adds the membership without a payment", async () => {
    const { business, monthly, base } = await setup();
    const { payment, membership } = await recordPayment(testDb, { ...base, amountPkr: 0, method: "cash", renewPlanId: monthly.id });
    expect(payment).toBeNull();
    expect(membership).not.toBeNull();
    expect(await memberFees(testDb, business, base.customerId, NOW)).toMatchObject({ state: "due", totalPkr: 5000 });
    // ...and three days later it's overdue.
    expect((await memberFees(testDb, business, base.customerId, at("2026-12-02"))).state).toBe("overdue");
  });

  it("part payment leaves the rest due, and paying the rest settles it", async () => {
    const { business, yearly, base } = await setup();
    await recordPayment(testDb, { ...base, amountPkr: 20000, method: "bank", renewPlanId: yearly.id });
    expect(await memberFees(testDb, business, base.customerId, NOW)).toMatchObject({ state: "due", balancePkr: 30000 });
    const { payment } = await recordPayment(testDb, { ...base, amountPkr: 30000, method: "jazzcash" });
    expect(payment!.receiptNo).toBe(2);
    expect((await memberFees(testDb, business, base.customerId, NOW)).state).toBe("paid");
  });

  it("if anything fails, nothing is saved (no membership without its payment)", async () => {
    const { monthly, base } = await setup();
    await expect(
      recordPayment(testDb, { ...base, amountPkr: 5000, method: "cash", renewPlanId: monthly.id, renewStartOn: "2026-12-05" }),
    ).rejects.toThrow(/future/);
    expect(await membershipsOf(testDb, base.businessId, base.customerId)).toHaveLength(0);
    expect(await paymentsOf(testDb, base.businessId, base.customerId)).toHaveLength(0);
  });
});

describe("payment only", () => {
  it("one payment settles two unpaid months", async () => {
    const { business, monthly, base } = await setup();
    await recordPayment(testDb, { ...base, amountPkr: 0, method: "cash", renewPlanId: monthly.id });
    await recordPayment(testDb, { ...base, amountPkr: 0, method: "cash", renewPlanId: monthly.id });
    expect((await memberFees(testDb, business, base.customerId, NOW)).balancePkr).toBe(10000);
    const { payment } = await recordPayment(testDb, { ...base, amountPkr: 10000, method: "easypaisa" });
    const [first] = (await membershipsOf(testDb, business.id, base.customerId)).reverse();
    expect(payment!.membershipId).toBe(first.id); // linked to the oldest unpaid one
    expect((await memberFees(testDb, business, base.customerId, NOW)).state).toBe("paid");
  });

  it("with nothing owed it's a general payment (e.g. a personal training session)", async () => {
    const { base } = await setup();
    const { payment } = await recordPayment(testDb, { ...base, amountPkr: 1500, method: "cash", note: "PT session" });
    expect(payment).toMatchObject({ membershipId: null, note: "PT session" });
  });

  it("checks the details in plain words", async () => {
    const { base } = await setup();
    const pay = (extra: Partial<Parameters<typeof recordPayment>[1]>) => recordPayment(testDb, { ...base, amountPkr: 1000, method: "cash", ...extra });
    await expect(pay({ amountPkr: 0 })).rejects.toThrow(/enter the amount/);
    await expect(pay({ amountPkr: -5 })).rejects.toThrow(/whole number/);
    await expect(pay({ amountPkr: 99.5 })).rejects.toThrow(/whole number/);
    await expect(pay({ method: "bitcoin" as never })).rejects.toThrow(/how they paid/);
    await expect(pay({ paidOn: "2026-11-30" })).rejects.toThrow(/future/);
    await expect(pay({ paidOn: "2026-10-01" })).rejects.toThrow(/month ago/);
    await expect(pay({ note: "x".repeat(201) })).rejects.toThrow(/too long/);
    // A payment written up a few days late is fine.
    expect((await pay({ paidOn: "2026-11-25" })).payment!.paidOn).toBe("2026-11-25");
  });

  it("refuses another gym's member", async () => {
    const a = await setup();
    const b = await setup();
    await expect(recordPayment(testDb, { ...b.base, customerId: a.member.id, amountPkr: 100, method: "cash" })).rejects.toThrow(/Member not found/);
  });
});

describe("receipt numbers", () => {
  it("count up per gym, even when payments are recorded at the same moment", async () => {
    const a = await setup();
    const b = await setup();
    const many = Array.from({ length: 8 }, () => recordPayment(testDb, { ...a.base, amountPkr: 100, method: "cash" }));
    await Promise.all(many);
    await recordPayment(testDb, { ...b.base, amountPkr: 100, method: "cash" });
    const rows = await testDb.select({ no: payments.receiptNo }).from(payments).where(eq(payments.businessId, a.business.id));
    expect(rows.map((r) => r.no).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const [other] = await testDb.select({ no: payments.receiptNo }).from(payments).where(eq(payments.businessId, b.business.id));
    expect(other.no).toBe(1); // the other gym starts at 1
  });
});

describe("receipts", () => {
  it("shows the gym, member, period and the balance at that time (old receipts never change)", async () => {
    const { business, yearly, base } = await setup();
    const first = await recordPayment(testDb, { ...base, amountPkr: 20000, method: "bank", renewPlanId: yearly.id, note: "TID 778" });
    const second = await recordPayment(testDb, { ...base, amountPkr: 30000, method: "cash" });

    const r1 = await getReceipt(testDb, business.id, first.payment!.id);
    expect(r1).toMatchObject({
      business: { name: business.name },
      member: { name: "Bilal Khan", phone: "+923001234567" },
      membership: { planName: "Yearly", startsOn: "2026-11-29", endsOn: "2027-11-28" },
      balanceAfterPkr: 30000,
    });
    expect(r1!.payment.note).toBe("TID 778");
    expect((await getReceipt(testDb, business.id, second.payment!.id))!.balanceAfterPkr).toBe(0);
  });

  it("can't be opened by another gym", async () => {
    const a = await setup();
    const b = await setup();
    const { payment } = await recordPayment(testDb, { ...a.base, amountPkr: 100, method: "cash" });
    expect(await getReceipt(testDb, b.business.id, payment!.id)).toBeNull();
  });
});

describe("voiding", () => {
  it("a voided payment stays on record but no longer counts", async () => {
    const { business, monthly, base } = await setup();
    const { payment } = await recordPayment(testDb, { ...base, amountPkr: 5000, method: "cash", renewPlanId: monthly.id });
    await voidPayment(testDb, business.id, payment!.id, NOW);
    await expect(voidPayment(testDb, business.id, payment!.id, NOW)).rejects.toThrow(/already voided/);
    expect(await memberFees(testDb, business, base.customerId, NOW)).toMatchObject({ state: "due", totalPkr: 5000 });
    const [row] = await paymentsOf(testDb, business.id, base.customerId);
    expect(row.payment.voidedAt).not.toBeNull();
    // The next payment does NOT reuse the voided receipt number.
    const next = await recordPayment(testDb, { ...base, amountPkr: 5000, method: "cash" });
    expect(next.payment!.receiptNo).toBe(2);
  });

  it("another gym can't void it", async () => {
    const a = await setup();
    const b = await setup();
    const { payment } = await recordPayment(testDb, { ...a.base, amountPkr: 100, method: "cash" });
    await expect(voidPayment(testDb, b.business.id, payment!.id)).rejects.toThrow(/not found/);
  });
});

describe("fee status in the member list", () => {
  it("matches the member page, including credit from a cancelled period", async () => {
    const { business, monthly, base } = await setup();
    const { membership } = await recordPayment(testDb, { ...base, amountPkr: 5000, method: "cash", renewPlanId: monthly.id });
    // Wrong period entered: cancel it and add the right one. The Rs 5,000 still counts.
    await cancelMembership(testDb, business.id, membership!.id, NOW);
    await recordPayment(testDb, { ...base, amountPkr: 0, method: "cash", renewPlanId: monthly.id });
    expect((await memberFees(testDb, business, base.customerId, NOW)).state).toBe("paid");
    const [row] = await listMembers(testDb, business, { now: NOW });
    expect(row.fee.state).toBe("paid");
    expect(row.status.state).toBe("active");
  });
});

describe("deleting a member's data", () => {
  it("erases payment notes but keeps the amounts for reports", async () => {
    const { business, base } = await setup();
    await recordPayment(testDb, { ...base, amountPkr: 2500, method: "cash", note: "Paid by brother, 0321 5555555" });
    await deleteCustomerData(testDb, business.id, base.customerId, NOW);
    const [row] = await testDb.select().from(payments).where(eq(payments.customerId, base.customerId));
    expect(row).toMatchObject({ amountPkr: 2500, note: null });
  });
});
