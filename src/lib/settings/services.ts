/**
 * Services: the kinds of personal training session members can book, e.g.
 * "Personal Training 60 min". Like trainers, services are deactivated rather
 * than deleted, so past bookings keep their history.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { services } from "@/lib/db/schema";
import { SettingsError } from "./errors";

export interface ServiceInput {
  name: string;
  durationMinutes: number;
  pricePkr?: number | null;
  bookableOnline: boolean;
  active: boolean;
}

function validate(input: ServiceInput) {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new SettingsError("Please enter a service name");
  if (name.length > 60) throw new SettingsError("Service name is too long (max 60 characters)");
  const duration = Number(input.durationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
    throw new SettingsError("Duration must be between 5 and 480 minutes");
  }
  let price: number | null = null;
  if (input.pricePkr !== null && input.pricePkr !== undefined && String(input.pricePkr) !== "") {
    price = Number(input.pricePkr);
    if (!Number.isInteger(price) || price < 0 || price > 1_000_000) throw new SettingsError("Price must be a whole number of rupees");
  }
  return { name, durationMinutes: duration, pricePkr: price, bookableOnline: !!input.bookableOnline, active: !!input.active };
}

export async function createService(db: Db, businessId: string, input: ServiceInput) {
  const values = validate(input);
  const existing = await db.select({ sortOrder: services.sortOrder }).from(services).where(eq(services.businessId, businessId));
  const sortOrder = existing.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1;
  const [row] = await db.insert(services).values({ businessId, sortOrder, ...values }).returning();
  return row;
}

/**
 * Edit a service. Changing the duration does NOT change bookings already
 * made; it only applies to new bookings.
 */
export async function updateService(db: Db, businessId: string, serviceId: string, input: ServiceInput) {
  const [existing] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, serviceId), eq(services.businessId, businessId)));
  if (!existing) throw new SettingsError("Service not found");
  const values = validate(input);
  const [row] = await db.update(services).set(values).where(eq(services.id, serviceId)).returning();
  return row;
}
