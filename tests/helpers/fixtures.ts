/** Small factory functions that create test data with minimal typing. */
import { createBusinessWithDefaults } from "@/lib/business/setup";
import { eq } from "drizzle-orm";
import { bookingItems, bookings, businesses, customers, resources, services } from "@/lib/db/schema";
import { testDb } from "./db";

let counter = 0;

/** Every business is a gym; the label only makes test slugs easier to read. */
export async function makeBusiness(label = "gym") {
  counter += 1;
  return createBusinessWithDefaults(testDb, {
    slug: `test-${label}-${counter}`,
    name: `Test ${label} ${counter}`,
    adminEmail: `admin${counter}@example.test`,
    adminPassword: "password123",
  });
}

/**
 * A gym with tax switched off (0%), for tests about dates, payments and
 * check-ins, so their rupee amounts stay simple. Tax has its own tests.
 */
export async function makeBusinessWithoutTax(label = "gym") {
  const business = await makeBusiness(label);
  const [row] = await testDb.update(businesses).set({ taxRateBp: 0 }).where(eq(businesses.id, business.id)).returning();
  return row;
}

export async function makeResource(businessId: string, name = "Coach Test") {
  const [row] = await testDb.insert(resources).values({ businessId, name }).returning();
  return row;
}

export async function makeService(businessId: string, durationMinutes = 30) {
  const [row] = await testDb
    .insert(services)
    .values({ businessId, name: `Service ${durationMinutes}m`, durationMinutes })
    .returning();
  return row;
}

export async function makeCustomer(businessId: string, phone = "+923001234567") {
  const [row] = await testDb
    .insert(customers)
    .values({ businessId, name: "Test Customer", phone })
    .returning();
  return row;
}

/** Inserts a one-item booking directly (bypassing the booking engine). */
export async function insertBooking(
  db: Pick<typeof testDb, "insert">,
  opts: {
    businessId: string;
    customerId: string;
    resourceId: string;
    serviceId: string;
    startsAt: Date;
    endsAt: Date;
    blocksTime?: boolean;
  },
) {
  const [booking] = await db
    .insert(bookings)
    .values({
      businessId: opts.businessId,
      customerId: opts.customerId,
      source: "phone",
      startsAt: opts.startsAt,
      endsAt: opts.endsAt,
    })
    .returning();
  await db.insert(bookingItems).values({
    businessId: opts.businessId,
    bookingId: booking.id,
    serviceId: opts.serviceId,
    resourceId: opts.resourceId,
    startsAt: opts.startsAt,
    endsAt: opts.endsAt,
    blocksTime: opts.blocksTime ?? true,
  });
  return booking;
}
