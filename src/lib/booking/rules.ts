/**
 * Timing rules: when is a booking time acceptable?
 *
 * ONLINE (customers on the public page / rescheduling via their link):
 *   - not in the past
 *   - at least `min_notice_minutes` from now (configurable per business)
 *   - no more than `max_advance_days` ahead
 *   - on the business's slot grid (e.g. every 15 minutes)
 *
 * STAFF (phone / walk-in bookings made by the receptionist):
 *   - no minimum notice (a walk-in can be booked "now")
 *   - may start up to STAFF_PAST_GRACE_MINUTES in the past, so a walk-in
 *     at 10:07 can still go into the 10:00 slot
 */
import { addDays, localToday, toLocalParts } from "@/lib/time";
import type { Business } from "./context";
import { BookingError } from "./errors";

export const STAFF_PAST_GRACE_MINUTES = 30;
const MINUTE = 60_000;

export type BookingMode = "online" | "staff";

/** The earliest moment a booking may start right now. */
export function earliestStart(business: Business, mode: BookingMode, now: Date): Date {
  return mode === "online"
    ? new Date(now.getTime() + business.minNoticeMinutes * MINUTE)
    : new Date(now.getTime() - STAFF_PAST_GRACE_MINUTES * MINUTE);
}

/** The last local date customers may book online. */
export function lastBookableDate(business: Pick<Business, "timezone" | "maxAdvanceDays">, now: Date) {
  return addDays(localToday(business.timezone, now), business.maxAdvanceDays);
}

/** Throws a friendly BookingError if `startsAt` breaks a timing rule. */
export function checkStartTime(business: Business, startsAt: Date, mode: BookingMode, now: Date) {
  if (Number.isNaN(startsAt.getTime())) {
    throw new BookingError("INVALID_INPUT", "Please choose a valid date and time");
  }
  const pastLimit = mode === "online" ? now : earliestStart(business, "staff", now);
  if (startsAt < pastLimit) {
    throw new BookingError("IN_THE_PAST", "That time has already passed. Please choose a later time.");
  }
  if (mode === "staff") return;

  if (startsAt < earliestStart(business, "online", now)) {
    throw new BookingError("TOO_SOON", `Online bookings need at least ${describeMinutes(business.minNoticeMinutes)} notice. Please call us for sooner times.`);
  }
  const local = toLocalParts(startsAt, business.timezone);
  if (local.date > lastBookableDate(business, now)) {
    throw new BookingError("TOO_FAR_AHEAD", `You can book up to ${business.maxAdvanceDays} days ahead`);
  }
  if (local.minute % business.slotStepMinutes !== 0) {
    throw new BookingError("INVALID_INPUT", "Please choose one of the times shown");
  }
}

/** 90 -> "1 hour 30 minutes", 1440 -> "24 hours" */
export function describeMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h === 1 ? "" : "s"}`);
  if (m || !h) parts.push(`${m} minute${m === 1 ? "" : "s"}`);
  return parts.join(" ");
}
