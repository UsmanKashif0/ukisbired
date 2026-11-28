/**
 * Unit tests for the pure availability maths (no database).
 * Times use a fake day: "minute 600" = 10:00 on that day, in UTC for simplicity.
 */
import { describe, expect, it } from "vitest";
import {
  computeSlots,
  isFree,
  planAt,
  type ResourceDay,
  type ServiceRequest,
} from "@/lib/booking/availability";

const DAY = Date.UTC(2026, 11, 2); // 2026-12-02 00:00 UTC
const t = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return DAY + (h * 60 + m) * 60_000;
};
const span = (a: string, b: string) => ({ start: t(a), end: t(b) });
const at = (hhmm: string) => new Date(t(hhmm));
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

function day(resourceId: string, windows: [string, string][], busy: [string, string][] = []): ResourceDay {
  return {
    resourceId,
    windows: windows.map(([a, b]) => span(a, b)),
    busy: busy.map(([a, b]) => span(a, b)),
  };
}
const days = (...list: ResourceDay[]) => new Map(list.map((d) => [d.resourceId, d]));
const req = (serviceId: string, durationMinutes: number, candidates: string[]): ServiceRequest => ({
  serviceId,
  durationMinutes,
  candidates,
});
const rules = (earliest = "00:00", step = 30) => ({
  stepMinutes: step,
  dayStart: new Date(DAY),
  earliestStart: at(earliest),
});

describe("isFree", () => {
  const d = day("A", [["10:00", "12:00"]], [["10:30", "11:00"]]);
  it("is free inside working hours with nothing booked", () =>
    expect(isFree(d, span("10:00", "10:30"))).toBe(true));
  it("is busy when overlapping a booking", () => expect(isFree(d, span("10:15", "10:45"))).toBe(false));
  it("allows back-to-back with a booking", () => expect(isFree(d, span("11:00", "11:30"))).toBe(true));
  it("must finish before closing time", () => expect(isFree(d, span("11:45", "12:15"))).toBe(false));
  it("can't start before opening", () => expect(isFree(d, span("09:45", "10:15"))).toBe(false));
  it("unknown person is never free", () => expect(isFree(undefined, span("10:00", "10:30"))).toBe(false));
});

describe("computeSlots", () => {
  it("lists every start time where the service fits", () => {
    const slots = computeSlots([req("cut", 30, ["A"])], days(day("A", [["10:00", "12:00"]])), rules());
    expect(slots.map((s) => hhmm(s.startsAt))).toEqual(["10:00", "10:30", "11:00", "11:30"]);
  });

  it("skips busy times and respects split shifts (lunch break)", () => {
    const d = day("A", [["10:00", "11:00"], ["14:00", "15:00"]], [["10:30", "11:00"]]);
    const slots = computeSlots([req("x", 30, ["A"])], days(d), rules());
    expect(slots.map((s) => hhmm(s.startsAt))).toEqual(["10:00", "14:00", "14:30"]);
  });

  it("hides slots before the earliest allowed start (minimum notice)", () => {
    const slots = computeSlots([req("x", 30, ["A"])], days(day("A", [["10:00", "12:00"]])), rules("10:45"));
    expect(slots.map((s) => hhmm(s.startsAt))).toEqual(["11:00", "11:30"]);
  });

  it("'any available' uses whoever is free", () => {
    const a = day("A", [["10:00", "11:00"]], [["10:00", "11:00"]]); // A fully booked
    const b = day("B", [["10:00", "11:00"]]);
    const slots = computeSlots([req("x", 30, ["A", "B"])], days(a, b), rules());
    expect(slots.map((s) => [hhmm(s.startsAt), s.items[0].resourceId])).toEqual([
      ["10:00", "B"],
      ["10:30", "B"],
    ]);
  });

  it("has no slots when nobody works that day", () => {
    expect(computeSlots([req("x", 30, ["A"])], days(day("A", [])), rules())).toEqual([]);
  });

  it("uses the business's slot step (15 minutes)", () => {
    const slots = computeSlots([req("x", 30, ["A"])], days(day("A", [["10:00", "11:00"]])), rules("00:00", 15));
    expect(slots.map((s) => hhmm(s.startsAt))).toEqual(["10:00", "10:15", "10:30"]);
  });
});

describe("planAt – multi-service bookings (salon)", () => {
  const sana = day("Sana", [["11:00", "20:00"]]);
  const hira = day("Hira", [["11:00", "20:00"]]);

  it("runs services back-to-back", () => {
    const plan = planAt(at("11:00"), [req("cut", 30, ["Sana"]), req("dry", 30, ["Sana"])], days(sana));
    expect(plan?.map((p) => [p.serviceId, p.resourceId, hhmm(p.startsAt), hhmm(p.endsAt)])).toEqual([
      ["cut", "Sana", "11:00", "11:30"],
      ["dry", "Sana", "11:30", "12:00"],
    ]);
  });

  it("lets each service have a different staff member", () => {
    const plan = planAt(at("11:00"), [req("cut", 30, ["Sana"]), req("facial", 60, ["Hira"])], days(sana, hira));
    expect(plan?.map((p) => [p.resourceId, hhmm(p.startsAt)])).toEqual([
      ["Sana", "11:00"],
      ["Hira", "11:30"],
    ]);
  });

  it("prefers keeping the customer with the same person", () => {
    const plan = planAt(
      at("11:00"),
      [req("cut", 30, ["Sana"]), req("dry", 30, ["Hira", "Sana"])], // Hira listed first...
      days(sana, hira),
    );
    expect(plan?.[1].resourceId).toBe("Sana"); // ...but Sana continues
  });

  it("fails if ANY service in the sequence can't be done", () => {
    const busyHira = day("Hira", [["11:00", "20:00"]], [["11:30", "12:30"]]);
    expect(planAt(at("11:00"), [req("cut", 30, ["Sana"]), req("facial", 60, ["Hira"])], days(sana, busyHira))).toBeNull();
  });

  it("returns null for an empty request", () => expect(planAt(at("11:00"), [], days(sana))).toBeNull());
});
