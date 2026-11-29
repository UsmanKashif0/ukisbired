/**
 * Services: what customers can book. Like staff, services are deactivated
 * rather than deleted, so past bookings keep their history.
 * The kind (appointment / class) is chosen once when the service is created.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { services } from "@/lib/db/schema";
import { SettingsError } from "./errors";

export interface ServiceInput {
  name: string;
  durationMinutes: number;
  pricePkr?: number | null;
  defaultCapacity?: number | null;
  bookableOnline: boolean;
  active: boolean;
}

function validate(input: ServiceInput, kind: "appointment" | "class") {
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
  let capacity: number | null = null;
  if (kind === "class") {
    capacity = Number(input.defaultCapacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw new SettingsError("Class size must be between 1 and 500");
  }
  return { name, durationMinutes: duration, pricePkr: price, defaultCapacity: capacity, bookableOnline: !!input.bookableOnline, active: !!input.active };
}

export async function createService(db: Db, businessId: string, input: ServiceInput & { kind: "appointment" | "class" }) {
  const kind = input.kind === "class" ? "class" : "appointment";
  const values = validate(input, kind);
  const existing = await db.select({ sortOrder: services.sortOrder }).from(services).where(eq(services.businessId, businessId));
  const sortOrder = existing.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1;
  const [row] = await db.insert(services).values({ businessId, kind, sortOrder, ...values }).returning();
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
  const values = validate(input, existing.kind);
  const [row] = await db.update(services).set(values).where(eq(services.id, serviceId)).returning();
  return row;
}
