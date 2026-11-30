/** Small display helpers shared by many screens. */
import type { BookingStatus } from "@/lib/booking/bookings";
import { formatPkPhone } from "@/lib/phone";
import { formatLocalDate, formatLocalTime } from "@/lib/time";

/** A customer with this many no-shows (or more) gets a warning flag. We warn, never block. */
export const REPEAT_NO_SHOW_THRESHOLD = 2;

export const STATUS_LABEL: Record<BookingStatus, string> = {
  booked: "Booked",
  confirmed: "Confirmed",
  arrived: "Arrived",
  completed: "Completed",
  no_show: "No-show",
  cancelled: "Cancelled",
};

export const STATUS_STYLE: Record<BookingStatus, string> = {
  booked: "bg-slate-100 text-slate-700 ring-slate-300",
  confirmed: "bg-emerald-50 text-emerald-800 ring-emerald-300",
  arrived: "bg-indigo-50 text-indigo-800 ring-indigo-300",
  completed: "bg-slate-100 text-slate-500 ring-slate-200",
  no_show: "bg-red-50 text-red-700 ring-red-300",
  cancelled: "bg-slate-50 text-slate-400 ring-slate-200 line-through",
};

export const SOURCE_LABEL = { online: "Online", phone: "Phone", walk_in: "Walk-in" } as const;

export function timeRange(start: Date, end: Date, tz: string) {
  return `${formatLocalTime(start, tz)} – ${formatLocalTime(end, tz)}`;
}

export function dateAndTime(d: Date, tz: string) {
  return `${formatLocalDate(d, tz)}, ${formatLocalTime(d, tz)}`;
}

export function phoneDisplay(e164: string | null) {
  return e164 ? formatPkPhone(e164) : "—";
}

export function pkr(amount: number | null | undefined) {
  return amount == null ? "" : `Rs ${amount.toLocaleString("en-PK")}`;
}

/** "2026-12-01" -> "1 Dec 2026" (a calendar date, no time zone involved). */
export function dayLabel(date: string, opts: { year?: boolean } = {}) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(opts.year === false ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "1 Dec – 31 Dec 2026", or "1 Dec 2026 – 30 Nov 2027" across years. */
export function periodLabel(start: string, end: string) {
  return start.slice(0, 4) === end.slice(0, 4) ? `${dayLabel(start, { year: false })} – ${dayLabel(end)}` : `${dayLabel(start)} – ${dayLabel(end)}`;
}
