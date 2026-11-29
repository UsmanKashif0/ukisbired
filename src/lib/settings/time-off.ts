/**
 * Time off: leave for one staff member, or the whole business closed
 * (Eid, public holidays). Times are entered in local time and stored in UTC.
 * Adding time off over existing bookings is allowed (people get sick!) –
 * those bookings are flagged so staff can call the customers.
 */
import { and, asc, eq, gt } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { businesses, resources, timeOff } from "@/lib/db/schema";
import { addDays, hhmmToMinute, localToUtc } from "@/lib/time";
import { recheckFutureBookings, type RecheckResult } from "./attention";
import { SettingsError } from "./errors";

export interface TimeOffInput {
  /** null = the whole business is closed */
  resourceId: string | null;
  startDate: string; // "2026-12-25"
  endDate: string; // last day (inclusive) when allDay, else the end date
  allDay: boolean;
  startTime?: string; // "13:00" when not all day
  endTime?: string;
  reason?: string;
}

export async function addTimeOff(db: Db, businessId: string, input: TimeOffInput, now = new Date()) {
  const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
  if (!business) throw new SettingsError("Business not found");
  const tz = business.timezone;

  if (input.resourceId) {
    const [r] = await db
      .select({ id: resources.id })
      .from(resources)
      .where(and(eq(resources.id, input.resourceId), eq(resources.businessId, businessId)));
    if (!r) throw new SettingsError("Staff member not found");
  }

  let startsAt: Date;
  let endsAt: Date;
  try {
    if (input.allDay) {
      startsAt = localToUtc(input.startDate, 0, tz);
      endsAt = localToUtc(addDays(input.endDate, 1), 0, tz); // through the end of the last day
    } else {
      startsAt = localToUtc(input.startDate, hhmmToMinute(input.startTime ?? ""), tz);
      endsAt = localToUtc(input.endDate, hhmmToMinute(input.endTime ?? ""), tz);
    }
  } catch {
    throw new SettingsError("Please enter valid dates and times");
  }
  if (endsAt <= startsAt) throw new SettingsError("The end must be after the start");
  if (endsAt <= now) throw new SettingsError("This time off is entirely in the past");
  if (endsAt.getTime() - startsAt.getTime() > 366 * 86_400_000) throw new SettingsError("Time off can be at most one year");
  const reason = input.reason?.trim().slice(0, 80) || null;

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(timeOff)
      .values({ businessId, resourceId: input.resourceId, startsAt, endsAt, reason })
      .returning();
    const recheck = await recheckFutureBookings(tx, businessId, now);
    return { timeOff: row, ...recheck };
  });
}

export async function deleteTimeOff(db: Db, businessId: string, timeOffId: string): Promise<RecheckResult> {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(timeOff)
      .where(and(eq(timeOff.id, timeOffId), eq(timeOff.businessId, businessId)))
      .returning();
    if (deleted.length === 0) throw new SettingsError("Time off not found");
    return recheckFutureBookings(tx, businessId);
  });
}

/** Current and future time off, soonest first. */
export async function listUpcomingTimeOff(db: DbOrTx, businessId: string, now = new Date()) {
  return db
    .select({
      id: timeOff.id,
      resourceId: timeOff.resourceId,
      resourceName: resources.name,
      startsAt: timeOff.startsAt,
      endsAt: timeOff.endsAt,
      reason: timeOff.reason,
    })
    .from(timeOff)
    .leftJoin(resources, eq(resources.id, timeOff.resourceId))
    .where(and(eq(timeOff.businessId, businessId), gt(timeOff.endsAt, now)))
    .orderBy(asc(timeOff.startsAt));
}
