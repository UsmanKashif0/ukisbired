/**
 * FEASIBILITY: 100 simulated gyms, each run through weeks of realistic front-desk
 * activity in a random (but repeatable) order – joining, renewing, part payments,
 * couple plans, discounts, tax changes, check-ins, undo, voids, cancellations and
 * staff typos. After each simulation the books must still add up.
 *
 * What must always hold:
 *   1. Every membership's price = fee − discount + tax (tax rounded from its own rate).
 *   2. Receipt numbers are 1, 2, 3… per gym with no gaps or repeats.
 *   3. The member list and each member's own page agree on status and money owed.
 *   4. What a member owes = what they were charged − what they paid (nothing lost).
 *   5. One person's live memberships never overlap (no paying twice for a day).
 *   6. Couple/group plans: right number of people, exactly one payer.
 *   7. At most one check-in per member per day, on the right Pakistan date.
 *   8. Every refusal is a friendly message, never a crash.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBookingError } from "@/lib/booking/errors";
import { checkIns, membershipPlans, memberships, payments } from "@/lib/db/schema";
import { checkIn, todaysCheckIns, undoCheckIn } from "@/lib/members/checkins";
import {
  addMember,
  allocatePayments,
  cancelMembership,
  createPlan,
  listMembers,
  listPlans,
  memberStatus,
  membershipsOf,
  paidByMembership,
  setMemberDiscount,
  setTaxRate,
} from "@/lib/members/memberships";
import { memberFees, recordPayment, voidPayment, type PaymentMethod } from "@/lib/members/payments";
import { priceFor } from "@/lib/members/pricing";
import { isSettingsError } from "@/lib/settings/errors";
import { addDays, localToday, toLocalParts } from "@/lib/time";
import { makeBusiness } from "./helpers/fixtures";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
});
afterAll(() => testSql.end());

/** A small seeded random generator, so every scenario is repeatable. */
function rng(seed: number) {
  let a = seed * 2654435761 + 1;
  const next = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
  return { next, int, pick, chance: (p: number) => next() < p };
}

const METHODS: PaymentMethod[] = ["cash", "bank", "jazzcash", "easypaisa", "other"];
const NAMES = ["Ali Raza", "Sana Khan", "Bilal Ahmed", "Hina Saleem", "Usman Tariq", "Zara Malik", "Hamza Iqbal", "Ayesha Noor", "Fahad Butt", "Mariam Shah"];
const TZ = "Asia/Karachi";

interface Outcome {
  done: number;
  refused: number;
}

async function simulate(seed: number): Promise<Outcome> {
  const r = rng(seed);
  const business = await makeBusiness(`sim${seed}`);
  await setTaxRate(testDb, business.id, r.pick(["0", "16", "17.5"]));
  await createPlan(testDb, business.id, { name: "Couple Monthly", durationMonths: 1, pricePkr: r.pick([7000, 8000, 9999]), people: 2 });
  if (r.chance(0.3)) await createPlan(testDb, business.id, { name: "Family", durationMonths: 3, pricePkr: 30000, people: 3 });
  const plans = await listPlans(testDb, business.id, { activeOnly: true });
  const solo = plans.filter((p) => p.people === 1);

  let now = new Date(Date.UTC(2026, 9, r.int(1, 28), r.int(2, 14), r.int(0, 59))); // some day in Oct 2026
  const members: { id: string; name: string; phone: string }[] = [];
  let phoneCounter = 0;
  const newPerson = () => {
    phoneCounter++;
    return { name: r.pick(NAMES), phone: `0300${String(seed).padStart(3, "0")}${String(phoneCounter).padStart(4, "0")}` };
  };
  const outcome: Outcome = { done: 0, refused: 0 };

  /** Runs one action; a friendly refusal is fine, anything else fails the test. */
  async function attempt(fn: () => Promise<unknown>) {
    try {
      await fn();
      outcome.done++;
    } catch (err) {
      if (isSettingsError(err) || isBookingError(err)) outcome.refused++;
      else throw err;
    }
  }
  const randomDiscount = () =>
    r.pick([
      undefined, // use the saved one
      null, // none this time
      { kind: "percent" as const, value: r.int(5, 30) },
      { kind: "amount" as const, value: r.int(100, 3000) },
      { kind: "percent" as const, value: r.pick([0, 150]) }, // typo -> refused
    ]);

  const steps = r.int(18, 30);
  for (let step = 0; step < steps; step++) {
    now = new Date(now.getTime() + r.int(0, 4) * 86_400_000 + r.int(0, 10) * 3_600_000);
    const today = localToday(TZ, now);
    const op = members.length === 0 ? "join" : r.pick(["join", "join", "renew", "renew", "pay", "discount", "checkin", "checkin", "checkin", "undo", "void", "cancel", "tax", "couple"]);
    const member = members.length ? r.pick(members) : null;

    switch (op) {
      case "join":
        await attempt(async () => {
          const person = newPerson();
          const { member: m } = await addMember(testDb, { businessId: business.id, ...person });
          if (!members.some((x) => x.id === m.id)) members.push({ id: m.id, ...person });
          const plan = r.pick(solo);
          const full = priceFor(plan.pricePkr, null, (await currentTax()).taxRateBp).totalPkr;
          await recordPayment(testDb, {
            businessId: business.id,
            customerId: m.id,
            renewPlanId: plan.id,
            amountPkr: r.pick([full, full, Math.floor(full / 2), 0]),
            method: r.pick(METHODS),
            renewStartOn: r.chance(0.2) ? addDays(today, -r.int(0, 40)) : undefined, // sometimes backdated (or too far -> refused)
            now,
          });
        });
        break;
      case "renew":
        await attempt(() =>
          recordPayment(testDb, {
            businessId: business.id,
            customerId: member!.id,
            renewPlanId: r.pick(solo).id,
            discount: randomDiscount(),
            amountPkr: r.pick([0, r.int(1000, 20000)]),
            method: r.pick(METHODS),
            renewStartOn: r.chance(0.3) ? addDays(today, -r.int(0, 35)) : undefined,
            now,
          }),
        );
        break;
      case "couple":
        await attempt(async () => {
          const couple = plans.find((p) => p.people === 2)!;
          const partner = r.chance(0.5) && members.length > 1 ? r.pick(members.filter((x) => x.id !== member!.id)) : newPerson();
          const { partners } = await recordPayment(testDb, {
            businessId: business.id,
            customerId: member!.id,
            renewPlanId: couple.id,
            partners: [{ name: partner.name, phone: partner.phone }],
            discount: randomDiscount(),
            amountPkr: r.pick([0, r.int(1000, 12000)]),
            method: r.pick(METHODS),
            now,
          });
          for (const p of partners) {
            if (!members.some((x) => x.id === p.customerId)) members.push({ id: p.customerId, ...partner });
          }
        });
        break;
      case "pay":
        await attempt(() =>
          recordPayment(testDb, {
            businessId: business.id,
            customerId: member!.id,
            amountPkr: r.pick([0, r.int(1, 15000)]), // 0 -> refused
            method: r.pick(METHODS),
            paidOn: r.chance(0.2) ? addDays(today, -r.int(0, 40)) : undefined,
            note: r.chance(0.3) ? `TID ${r.int(1000, 9999)}` : undefined,
            now,
          }),
        );
        break;
      case "discount":
        await attempt(() =>
          setMemberDiscount(
            testDb,
            business.id,
            member!.id,
            r.pick([null, { kind: "percent", value: r.int(1, 50), reason: "friend" }, { kind: "amount", value: r.int(100, 5000) }, { kind: "percent", value: 0 }]),
          ),
        );
        break;
      case "checkin":
        await attempt(() => checkIn(testDb, business, member!.id, now));
        if (r.chance(0.3)) await attempt(() => checkIn(testDb, business, member!.id, new Date(now.getTime() + 3_600_000))); // tapped again
        break;
      case "undo":
        await attempt(async () => {
          const list = await todaysCheckIns(testDb, business, now);
          if (list.length) await undoCheckIn(testDb, business, r.pick(list).checkIn.id, now);
        });
        break;
      case "void":
        await attempt(async () => {
          const list = await testDb.select().from(payments).where(eq(payments.businessId, business.id));
          if (list.length) await voidPayment(testDb, business.id, r.pick(list).id, now); // may already be void -> refused
        });
        break;
      case "cancel":
        await attempt(async () => {
          const list = await testDb.select().from(memberships).where(eq(memberships.businessId, business.id));
          if (list.length) await cancelMembership(testDb, business.id, r.pick(list).id, now);
        });
        break;
      case "tax":
        await attempt(() => setTaxRate(testDb, business.id, r.pick(["0", "16", "17.5", "abc", "-3"])));
        break;
    }
  }

  async function currentTax() {
    const { businesses } = await import("@/lib/db/schema");
    const [row] = await testDb.select({ taxRateBp: businesses.taxRateBp }).from(businesses).where(eq(businesses.id, business.id));
    return row;
  }

  await checkInvariants(business, now);
  return outcome;
}

async function checkInvariants(business: { id: string; timezone: string }, now: Date) {
  const today = localToday(business.timezone, now);
  const allMemberships = await testDb.select().from(memberships).where(eq(memberships.businessId, business.id));
  const allPayments = await testDb.select().from(payments).where(eq(payments.businessId, business.id));
  const plans = await testDb.select().from(membershipPlans).where(eq(membershipPlans.businessId, business.id));

  // 1. Price maths on every membership (payers; partners are Rs 0).
  for (const m of allMemberships) {
    if (m.listPricePkr === 0) {
      expect(m.pricePkr).toBe(0);
      continue;
    }
    const expected = priceFor(m.listPricePkr, m.discountPkr ? { kind: "amount", value: m.discountPkr } : null, m.taxRateBp);
    expect({ tax: m.taxPkr, total: m.pricePkr }).toEqual({ tax: expected.taxPkr, total: expected.totalPkr });
    expect(m.discountPkr).toBeLessThanOrEqual(m.listPricePkr);
  }

  // 2. Receipt numbers 1..n.
  const numbers = allPayments.map((p) => p.receiptNo).sort((a, b) => a - b);
  expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  expect(allPayments.every((p) => p.amountPkr > 0)).toBe(true);

  // 3 + 4. List vs member page, and nothing lost.
  const rows = await listMembers(testDb, business, { now });
  for (const row of rows) {
    const own = allMemberships.filter((m) => m.customerId === row.id);
    const fee = await memberFees(testDb, business, row.id, now);
    expect({ state: row.fee.state, total: row.fee.totalPkr }).toEqual({ state: fee.state, total: fee.totalPkr });
    expect(row.status.state).toBe(memberStatus(await membershipsOf(testDb, business.id, row.id), today).state);
    expect(fee.state === "paid").toBe(fee.totalPkr === 0);

    const paid = paidByMembership(allPayments.filter((p) => own.some((m) => m.id === p.membershipId)));
    const charged = own.filter((m) => m.status === "active").reduce((s, m) => s + m.pricePkr, 0);
    const paidTotal = [...paid.values()].reduce((s, v) => s + v, 0);
    const { balancePkr, creditPkr } = allocatePayments(own, paid);
    expect(balancePkr - creditPkr).toBe(charged - paidTotal);

    // 5. Live memberships of one person never overlap.
    const live = own.filter((m) => m.status === "active").sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    for (let i = 1; i < live.length; i++) expect(live[i].startsOn > live[i - 1].endsOn).toBe(true);
  }

  // 6. Group plans: right size, exactly one payer (when the plan isn't free).
  const groups = new Map<string, typeof allMemberships>();
  for (const m of allMemberships) if (m.groupId) groups.set(m.groupId, [...(groups.get(m.groupId) ?? []), m]);
  for (const list of groups.values()) {
    const plan = plans.find((p) => p.id === list[0].planId)!;
    expect(list).toHaveLength(plan.people);
    expect(list.filter((m) => m.listPricePkr > 0)).toHaveLength(plan.pricePkr > 0 ? 1 : 0);
    expect(new Set(list.map((m) => m.customerId)).size).toBe(plan.people);
  }

  // 7. Check-ins: one per member per day, dated in Pakistan time.
  const visits = await testDb.select().from(checkIns).where(and(eq(checkIns.businessId, business.id)));
  const keys = visits.map((v) => `${v.customerId}:${v.checkinDate}`);
  expect(new Set(keys).size).toBe(keys.length);
  for (const v of visits) expect(v.checkinDate).toBe(toLocalParts(v.checkedInAt, business.timezone).date);
}

describe("100 simulated gyms: the books always add up", () => {
  const totals = { done: 0, refused: 0 };
  it.each(Array.from({ length: 100 }, (_, i) => i + 1))("gym #%i", async (seed) => {
    const result = await simulate(seed);
    totals.done += result.done;
    totals.refused += result.refused;
    expect(result.done).toBeGreaterThan(0);
  });
  afterAll(() => {
    console.log(`Feasibility: ${totals.done} actions done, ${totals.refused} friendly refusals, 0 crashes.`);
  });
});
