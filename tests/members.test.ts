/** Membership maths: period end dates and member status. Pure – no database. */
import { describe, expect, it } from "vitest";
import { memberStatus, periodEnd, type Membership } from "@/lib/members/memberships";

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

const m = (startsOn: string, endsOn: string, status: "active" | "cancelled" = "active") =>
  ({ id: `${startsOn}-${status}`, startsOn, endsOn, status }) as Membership;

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
