/** Membership maths: period end dates and member status. Pure – no database. */
import { describe, expect, it } from "vitest";
import { checkInWarning } from "@/lib/members/checkins-shared";
import { allocatePayments, feeStatus, memberStatus, paidByMembership, periodEnd, type FeeStatus, type MemberStatus, type Membership } from "@/lib/members/status";

describe("periodEnd", () => {
  it("ends the day before the same date next month", () => {
    expect(periodEnd("2026-11-29", 1)).toBe("2026-12-28");
    expect(periodEnd("2026-01-01", 1)).toBe("2026-01-31");
    expect(periodEnd("2026-12-15", 1)).toBe("2027-01-14");
  });
  it("a year runs to the day before the anniversary", () => {
    expect(periodEnd("2026-11-29", 12)).toBe("2027-11-28");
    expect(periodEnd("2028-02-29", 12)).toBe("2029-02-28"); // no 29 Feb next year
  });
  it("ends on the month's last day when the same date doesn't exist", () => {
    expect(periodEnd("2026-01-31", 1)).toBe("2026-02-28");
    expect(periodEnd("2026-01-29", 1)).toBe("2026-02-28");
    expect(periodEnd("2028-01-30", 1)).toBe("2028-02-29");
    expect(periodEnd("2026-01-28", 1)).toBe("2026-02-27");
  });
  it("back-to-back renewals leave no gaps", () => {
    let start = "2026-01-31";
    for (let i = 0; i < 24; i++) {
      const end = periodEnd(start, 1);
      expect(end >= start).toBe(true);
      const next = new Date(`${end}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      start = next.toISOString().slice(0, 10);
    }
  });
});

const m = (startsOn: string, endsOn: string, status: "active" | "cancelled" = "active", pricePkr = 5000) =>
  ({ id: `${startsOn}-${status}`, startsOn, endsOn, status, pricePkr }) as Membership;
/** Payments as {membershipId: amount}. */
const paid = (entries: [Membership, number][]) => new Map(entries.map(([mm, amount]) => [mm.id, amount]));

describe("memberStatus", () => {
  const today = "2026-11-29";
  it("no memberships = none", () => {
    expect(memberStatus([], today)).toMatchObject({ state: "none", daysLeft: 0, coveredUntil: null });
  });
  it("active with days left (today counts)", () => {
    expect(memberStatus([m("2026-11-15", "2026-12-14")], today)).toMatchObject({ state: "active", daysLeft: 16, coveredUntil: "2026-12-14" });
  });
  it("ending soon in the last 3 days, including the last day itself", () => {
    expect(memberStatus([m("2026-11-01", "2026-12-01")], today)).toMatchObject({ state: "ending_soon", daysLeft: 3 });
    expect(memberStatus([m("2026-11-01", "2026-11-29")], today)).toMatchObject({ state: "ending_soon", daysLeft: 1 });
    expect(memberStatus([m("2026-11-01", "2026-12-02")], today).state).toBe("active");
  });
  it("expired the day after the end date", () => {
    const s = memberStatus([m("2026-10-01", "2026-10-31"), m("2026-11-01", "2026-11-28")], today);
    expect(s).toMatchObject({ state: "expired", daysLeft: 0, coveredUntil: "2026-11-28" });
    expect(s.current?.startsOn).toBe("2026-11-01");
  });
  it("counts a renewal paid in advance", () => {
    const s = memberStatus([m("2026-11-01", "2026-11-30"), m("2026-12-01", "2026-12-31")], today);
    expect(s).toMatchObject({ state: "active", coveredUntil: "2026-12-31", daysLeft: 33 });
    expect(s.current?.startsOn).toBe("2026-11-01"); // the one covering today
  });
  it("ignores cancelled memberships", () => {
    expect(memberStatus([m("2026-11-15", "2026-12-14", "cancelled")], today).state).toBe("none");
    expect(memberStatus([m("2026-11-01", "2026-11-28"), m("2026-11-29", "2026-12-28", "cancelled")], today).state).toBe("expired");
  });
});

describe("paidByMembership", () => {
  it("adds up payments per membership, skipping voided and unlinked ones", () => {
    const map = paidByMembership([
      { membershipId: "a", amountPkr: 3000, voidedAt: null },
      { membershipId: "a", amountPkr: 2000, voidedAt: null },
      { membershipId: "a", amountPkr: 9999, voidedAt: new Date() },
      { membershipId: null, amountPkr: 500, voidedAt: null },
    ]);
    expect(map).toEqual(new Map([["a", 5000]]));
  });
});

describe("allocatePayments", () => {
  const nov = m("2026-11-01", "2026-11-30");
  const dec = m("2026-12-01", "2026-12-31");
  it("one payment can settle several unpaid months, oldest first", () => {
    expect(allocatePayments([nov, dec], paid([[dec, 10000]]))).toMatchObject({ balancePkr: 0, firstUnpaid: null });
    const part = allocatePayments([nov, dec], paid([[dec, 7000]]));
    expect(part.balancePkr).toBe(3000);
    expect(part.firstUnpaid?.startsOn).toBe("2026-12-01");
  });
  it("money paid for a cancelled period still counts as credit", () => {
    const wrong = m("2026-11-01", "2026-11-30", "cancelled");
    expect(allocatePayments([wrong, dec], paid([[wrong, 5000]]))).toMatchObject({ balancePkr: 0, creditPkr: 0 });
  });
  it("keeps overpayment as credit", () => {
    expect(allocatePayments([nov], paid([[nov, 6000]]))).toMatchObject({ balancePkr: 0, creditPkr: 1000 });
  });
});

describe("feeStatus", () => {
  const today = "2026-11-29";
  it("fully paid = paid", () => {
    const cur = m("2026-11-15", "2026-12-14");
    expect(feeStatus([cur], paid([[cur, 5000]]), today)).toMatchObject({ state: "paid", totalPkr: 0, dueSince: null });
  });
  it("no memberships = nothing owed", () => {
    expect(feeStatus([], new Map(), today).state).toBe("paid");
  });
  it("unpaid is due from the start date, overdue 3 days later", () => {
    const started = (d: string) => m(d, "2026-12-30");
    expect(feeStatus([started("2026-11-29")], new Map(), today)).toMatchObject({ state: "due", totalPkr: 5000, dueSince: "2026-11-29" });
    expect(feeStatus([started("2026-11-27")], new Map(), today).state).toBe("due"); // 2 days
    expect(feeStatus([started("2026-11-26")], new Map(), today).state).toBe("overdue"); // 3 days
  });
  it("part payment leaves the rest due", () => {
    const cur = m("2026-11-20", "2026-12-19");
    expect(feeStatus([cur], paid([[cur, 2000]]), today)).toMatchObject({ state: "overdue", balancePkr: 3000, totalPkr: 3000 });
  });
  it("not renewing: due the day after the last day, overdue 3 days after that", () => {
    const ended = (end: string) => m("2026-10-01", end);
    const pay = (mm: Membership) => paid([[mm, 5000]]);
    const a = ended("2026-11-28"); // expired today
    expect(feeStatus([a], pay(a), today)).toMatchObject({ state: "due", renewalPkr: 5000, dueSince: "2026-11-29" });
    const b = ended("2026-11-26"); // due 27th, 2 days ago
    expect(feeStatus([b], pay(b), today).state).toBe("due");
    const c = ended("2026-11-25"); // due 26th, 3 days ago
    expect(feeStatus([c], pay(c), today).state).toBe("overdue");
  });
  it("stops counting a non-renewal as overdue after 30 days (they've probably left)", () => {
    const old = m("2026-09-01", "2026-10-30"); // 30 days ago
    expect(feeStatus([old], paid([[old, 5000]]), today).state).toBe("overdue");
    const older = m("2026-09-01", "2026-10-29"); // 31 days ago
    expect(feeStatus([older], paid([[older, 5000]]), today).state).toBe("paid");
    // ...but money actually owed never expires.
    expect(feeStatus([older], new Map(), today)).toMatchObject({ state: "overdue", balancePkr: 5000, renewalPkr: 0 });
  });
  it("adds an unpaid balance and a missed renewal together", () => {
    const old = m("2026-10-01", "2026-10-31");
    expect(feeStatus([old], paid([[old, 3000]]), today)).toMatchObject({ state: "overdue", balancePkr: 2000, renewalPkr: 5000, totalPkr: 7000, dueSince: "2026-10-01" });
  });
  it("a renewal paid in advance means nothing is owed", () => {
    const cur = m("2026-11-01", "2026-11-30");
    const next = m("2026-12-01", "2026-12-31");
    expect(feeStatus([cur, next], paid([[cur, 5000], [next, 5000]]), today).state).toBe("paid");
  });
});

describe("checkInWarning", () => {
  const status = (state: MemberStatus["state"], daysLeft = 10) => ({ state, daysLeft, current: null, coveredUntil: null }) as MemberStatus;
  const fee = (state: FeeStatus["state"]) => ({ state, balancePkr: 0, renewalPkr: 0, totalPkr: 0, dueSince: null }) as FeeStatus;
  it("puts the most important problem first", () => {
    expect(checkInWarning(status("expired"), fee("overdue"))).toBe("expired");
    expect(checkInWarning(status("none"), fee("paid"))).toBe("no_membership");
    expect(checkInWarning(status("active"), fee("overdue"))).toBe("overdue");
    expect(checkInWarning(status("ending_soon"), fee("due"))).toBe("due");
    expect(checkInWarning(status("ending_soon"), fee("paid"))).toBe("ending_soon");
    expect(checkInWarning(status("active"), fee("paid"))).toBeNull();
  });
});
