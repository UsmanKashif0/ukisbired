/**
 * Customers are identified by phone number: the same number = the same
 * customer, so their whole booking history stays together.
 */
import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { customers } from "@/lib/db/schema";
import { normalizePkPhone } from "@/lib/phone";
import { BookingError } from "./errors";

export interface CustomerInput {
  name: string;
  phone: string;
}

/** Checks and cleans name + phone. Throws a friendly error if invalid. */
export function cleanCustomerInput(input: CustomerInput): { name: string; phone: string } {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new BookingError("INVALID_INPUT", "Please enter the customer's name");
  if (name.length > 80) throw new BookingError("INVALID_INPUT", "Name is too long (max 80 characters)");
  const phone = normalizePkPhone(input.phone);
  if (!phone.ok) throw new BookingError("INVALID_PHONE", phone.error);
  return { name, phone: phone.e164 };
}

/**
 * Finds the customer with this phone number, or creates them.
 * `updateName`: staff bookings correct the stored name; online bookings don't
 * (so a stranger typing someone's number can't rename them).
 */
export async function findOrCreateCustomer(
  db: DbOrTx,
  businessId: string,
  input: CustomerInput,
  opts: { updateName: boolean },
) {
  const { name, phone } = cleanCustomerInput(input);
  const [existing] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.businessId, businessId), eq(customers.phone, phone)));

  if (existing) {
    if (opts.updateName && existing.name !== name) {
      const [updated] = await db
        .update(customers)
        .set({ name })
        .where(eq(customers.id, existing.id))
        .returning();
      return updated;
    }
    return existing;
  }

  const [created] = await db.insert(customers).values({ businessId, name, phone }).returning();
  return created;
}
