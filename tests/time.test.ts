import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  daysBetween,
  formatLocalDate,
  formatLocalTime,
  hhmmToMinute,
  localToUtc,
  localToday,
  minuteToHHMM,
  startOfLocalDay,
  toLocalParts,
  weekdayOf,
} from "@/lib/time";

describe("Karachi <-> UTC", () => {
  it("10:00 PKT is 05:00 UTC", () => {
    expect(localToUtc("2026-11-29", 600).toISOString()).toBe("2026-11-29T05:00:00.000Z");
  });

  it("local midnight is 19:00 UTC the previous day", () => {
    expect(startOfLocalDay("2026-11-29").toISOString()).toBe("2026-11-28T19:00:00.000Z");
  });

  it("is the same offset all year (no daylight saving)", () => {
    expect(localToUtc("2026-06-15", 600).toISOString()).toBe("2026-06-15T05:00:00.000Z");
  });

  it("converts UTC back to local wall-clock parts", () => {
    // 2026-11-28 20:30 UTC = 2026-11-29 01:30 PKT, a Sunday
    expect(toLocalParts(new Date("2026-11-28T20:30:00Z"))).toEqual({
      date: "2026-11-29",
      minute: 90,
      weekday: 0,
    });
  });

  it("round-trips every 15 minutes of a day", () => {
    for (let minute = 0; minute < 1440; minute += 15) {
      const utc = localToUtc("2026-12-01", minute);
      expect(toLocalParts(utc)).toMatchObject({ date: "2026-12-01", minute });
    }
  });

  it("works for a time zone with daylight saving (London summer = UTC+1)", () => {
    expect(localToUtc("2026-07-01", 600, "Europe/London").toISOString()).toBe(
      "2026-07-01T09:00:00.000Z",
    );
  });

  it("knows 'today' in Karachi even when UTC is still yesterday", () => {
    expect(localToday("Asia/Karachi", new Date("2026-11-28T20:00:00Z"))).toBe("2026-11-29");
  });
});

describe("calendar helpers", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-11-29", 3)).toBe("2026-12-02");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("finds the weekday", () => expect(weekdayOf("2026-11-29")).toBe(0)); // Sunday
  it("converts HH:MM", () => {
    expect(hhmmToMinute("14:30")).toBe(870);
    expect(minuteToHHMM(870)).toBe("14:30");
    expect(() => hhmmToMinute("25:00")).toThrow();
  });
  it("rejects malformed dates", () => expect(() => addDays("29-11-2026", 1)).toThrow());
  it("adds months, keeping the day where possible and clamping short months", () => {
    expect(addMonths("2026-11-29", 1)).toBe("2026-12-29");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29"); // leap year
    expect(addMonths("2026-11-29", 12)).toBe("2027-11-29");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
  });
  it("counts days between dates", () => {
    expect(daysBetween("2026-11-29", "2026-12-02")).toBe(3);
    expect(daysBetween("2026-12-02", "2026-11-29")).toBe(-3);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("display formatting", () => {
  const instant = new Date("2026-11-29T10:30:00Z"); // 3:30 PM PKT
  it("formats the time in PKT", () => expect(formatLocalTime(instant)).toBe("3:30 PM"));
  it("formats the date in PKT", () => expect(formatLocalDate(instant)).toBe("Sun, 29 Nov"));
});
