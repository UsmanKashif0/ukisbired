/**
 * Time zone helpers.
 *
 * GOLDEN RULE: the database stores every moment in UTC. We only convert to
 * the business's local time (Asia/Karachi = UTC+5, no daylight saving) when
 * SHOWING a time to a person, or when reading a person's input such as
 * "29 Nov at 3:30 PM".
 *
 * Working hours are the one exception: "Mon 10:00-14:00" is a weekly
 * wall-clock schedule, so we store it as minutes after local midnight
 * (10:00 -> 600) and convert to UTC only for a specific date.
 *
 * We use the built-in Intl API (no extra library) and look up the offset
 * for each date, so it would still be correct for a city with daylight saving.
 */

export const DEFAULT_TZ = "Asia/Karachi";

/** A calendar date in local time, written "YYYY-MM-DD". */
export type LocalDate = string;

export interface LocalParts {
  date: LocalDate; // "2026-11-29"
  minute: number; // minutes after local midnight, 0..1439
  weekday: number; // 0 = Sunday ... 6 = Saturday
}

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = partsFormatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
    partsFormatterCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** What does the clock on the wall say at this UTC moment, in time zone `tz`? */
export function toLocalParts(instant: Date, tz: string = DEFAULT_TZ): LocalParts {
  const p = Object.fromEntries(
    partsFormatter(tz)
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
    weekday: WEEKDAYS.indexOf(p.weekday),
  };
}

/** Offset of `tz` from UTC at a given moment, in minutes (Karachi = +300). */
function offsetMinutes(instant: Date, tz: string): number {
  const p = Object.fromEntries(
    partsFormatter(tz)
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  const asIfUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return Math.round((asIfUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/**
 * Local date + minutes after midnight -> the exact UTC moment.
 * Example (Karachi): ("2026-11-29", 600) -> 2026-11-29T05:00:00Z  (10:00 PKT)
 */
export function localToUtc(date: LocalDate, minute: number, tz: string = DEFAULT_TZ): Date {
  assertLocalDate(date);
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minute);
  // First guess the offset, then re-check it at the corrected moment
  // (only matters for time zones that switch to/from daylight saving).
  const first = guess - offsetMinutes(new Date(guess), tz) * 60000;
  const second = guess - offsetMinutes(new Date(first), tz) * 60000;
  return new Date(second);
}

/** UTC start of a local calendar day (00:00 local). */
export function startOfLocalDay(date: LocalDate, tz: string = DEFAULT_TZ): Date {
  return localToUtc(date, 0, tz);
}

/** Today's date in the business's time zone. */
export function localToday(tz: string = DEFAULT_TZ, now: Date = new Date()): LocalDate {
  return toLocalParts(now, tz).date;
}

/** "2026-11-29" + 3 -> "2026-12-02" (pure calendar maths, no time zones involved). */
export function addDays(date: LocalDate, days: number): LocalDate {
  assertLocalDate(date);
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * "2026-01-31" + 1 month -> "2026-02-28". If the target month is shorter, the
 * day is clamped to its last day (no spilling into the next month).
 */
export function addMonths(date: LocalDate, months: number): LocalDate {
  assertLocalDate(date);
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both "YYYY-MM-DD"); negative if `to` is earlier. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  assertLocalDate(from);
  assertLocalDate(to);
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Day of week of a local date: 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(date: LocalDate): number {
  assertLocalDate(date);
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * 60000);
}

/** "Sat, 29 Nov" – used in messages and the dashboard. */
export function formatLocalDate(instant: Date, tz: string = DEFAULT_TZ): string {
  // Built from parts so the result is identical on every server/ICU version.
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" })
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  return `${p.weekday}, ${p.day} ${p.month}`;
}

/** "3:30 PM" – used in messages and the dashboard. */
export function formatLocalTime(instant: Date, tz: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(instant);
}

/** 600 -> "10:00" (24-hour, for settings screens). */
export function minuteToHHMM(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "10:00" -> 600. Throws on bad input. */
export function hhmmToMinute(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) throw new Error(`Invalid time "${hhmm}", expected HH:MM`);
  return Number(match[1]) * 60 + Number(match[2]);
}

function assertLocalDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  }
}
