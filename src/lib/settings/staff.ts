/**
 * Staff (resources): add/edit, which services they do, weekly working hours.
 *
 * Staff are never deleted (their past bookings must stay in the history);
 * they are deactivated instead, which hides them from new bookings.
 * Every change that can affect availability re-checks upcoming bookings.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { resourceServices, resources, services, workingHours } from "@/lib/db/schema";
import { hhmmToMinute } from "@/lib/time";
import { recheckFutureBookings, type RecheckResult } from "./attention";
import { SettingsError } from "./errors";

function cleanName(value: string, label: string, max = 60) {
  const v = (value ?? "").trim().replace(/\s+/g, " ");
  if (v.length < 2) throw new SettingsError(`Please enter a ${label}`);
  if (v.length > max) throw new SettingsError(`${label[0].toUpperCase()}${label.slice(1)} is too long (max ${max} characters)`);
  return v;
}

async function getOwnResource(db: Db, businessId: string, resourceId: string) {
  const [r] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, resourceId), eq(resources.businessId, businessId)));
  if (!r) throw new SettingsError("Staff member not found");
  return r;
}

export async function createResource(db: Db, businessId: string, input: { name: string; title?: string }) {
  const name = cleanName(input.name, "name");
  const title = input.title?.trim() ? cleanName(input.title, "job title") : null;
  const existing = await db.select({ sortOrder: resources.sortOrder }).from(resources).where(eq(resources.businessId, businessId));
  const sortOrder = existing.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
  const [row] = await db.insert(resources).values({ businessId, name, title, sortOrder }).returning();
  return row;
}

export async function updateResource(
  db: Db,
  businessId: string,
  resourceId: string,
  input: { name: string; title?: string; active: boolean },
): Promise<RecheckResult> {
  await getOwnResource(db, businessId, resourceId);
  const name = cleanName(input.name, "name");
  const title = input.title?.trim() ? cleanName(input.title, "job title") : null;
  return db.transaction(async (tx) => {
    await tx.update(resources).set({ name, title, active: input.active }).where(eq(resources.id, resourceId));
    return recheckFutureBookings(tx, businessId);
  });
}

/** Replace the list of services this person does. */
export async function setResourceServices(
  db: Db,
  businessId: string,
  resourceId: string,
  serviceIds: string[],
): Promise<RecheckResult> {
  await getOwnResource(db, businessId, resourceId);
  const unique = [...new Set(serviceIds)];
  if (unique.length > 0) {
    const own = await db.select({ id: services.id }).from(services).where(eq(services.businessId, businessId));
    const ownIds = new Set(own.map((s) => s.id));
    if (unique.some((id) => !ownIds.has(id))) throw new SettingsError("Unknown service");
  }
  return db.transaction(async (tx) => {
    await tx.delete(resourceServices).where(eq(resourceServices.resourceId, resourceId));
    if (unique.length) {
      await tx.insert(resourceServices).values(unique.map((serviceId) => ({ businessId, resourceId, serviceId })));
    }
    return recheckFutureBookings(tx, businessId);
  });
}

export interface HoursRange {
  weekday: number; // 0 = Sunday ... 6 = Saturday
  start: string; // "10:00"
  end: string; // "14:00"  ("24:00" allowed for midnight)
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MAX_RANGES_PER_DAY = 4;

/** Checks a weekly schedule and turns "10:00" into minutes. Throws friendly errors. */
export function validateHours(ranges: HoursRange[]) {
  const parsed = ranges.map((r) => {
    if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) throw new SettingsError("Invalid day");
    const day = DAY_NAMES[r.weekday];
    let startMinute: number;
    let endMinute: number;
    try {
      startMinute = hhmmToMinute(r.start);
      // "24:00" or "00:00" as a closing time means midnight (end of the day).
      endMinute = r.end === "24:00" || r.end === "00:00" ? 1440 : hhmmToMinute(r.end);
    } catch {
      throw new SettingsError(`${day}: please enter times like 09:00`);
    }
    if (startMinute >= endMinute) throw new SettingsError(`${day}: the closing time must be after the opening time`);
    return { weekday: r.weekday, startMinute, endMinute };
  });

  for (let day = 0; day < 7; day++) {
    const list = parsed.filter((p) => p.weekday === day).sort((a, b) => a.startMinute - b.startMinute);
    if (list.length > MAX_RANGES_PER_DAY) throw new SettingsError(`${DAY_NAMES[day]}: at most ${MAX_RANGES_PER_DAY} time ranges`);
    for (let i = 1; i < list.length; i++) {
      if (list[i].startMinute < list[i - 1].endMinute) throw new SettingsError(`${DAY_NAMES[day]}: time ranges overlap`);
    }
  }
  return parsed;
}

/** Replace a person's whole weekly schedule. */
export async function setWorkingHours(
  db: Db,
  businessId: string,
  resourceId: string,
  ranges: HoursRange[],
): Promise<RecheckResult> {
  await getOwnResource(db, businessId, resourceId);
  const parsed = validateHours(ranges);
  return db.transaction(async (tx) => {
    await tx.delete(workingHours).where(eq(workingHours.resourceId, resourceId));
    if (parsed.length) {
      await tx.insert(workingHours).values(parsed.map((p) => ({ ...p, businessId, resourceId })));
    }
    return recheckFutureBookings(tx, businessId);
  });
}
