/**
 * DELETE A CUSTOMER'S DATA (privacy request, for the owner).
 *
 * What happens, all in one transaction:
 *   - upcoming bookings are cancelled (their slots become free) and their
 *     unsent messages are stopped;
 *   - all their action links stop working;
 *   - the text and phone number of messages sent to them are erased;
 *   - their name becomes "Deleted customer" and their phone number is removed.
 *
 * What stays: anonymous booking rows (date, service, status), so the reports
 * (bookings, no-show rate, …) remain correct. Nothing identifies the person.
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { actionTokens, bookingItems, bookings, customers, messageLog, scheduledMessages } from "@/lib/db/schema";
import { SettingsError } from "@/lib/settings/errors";

export const DELETED_NAME = "Deleted customer";

export async function deleteCustomerData(db: Db, businessId: string, customerId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const [customer] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId)))
      .for("update");
    if (!customer) throw new SettingsError("Customer not found");
    if (customer.deletedAt) return { cancelledBookings: 0 };

    const allBookingIds = (await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.customerId, customerId))).map((b) => b.id);

    // 1. Cancel upcoming bookings so their slots are free for others.
    const upcoming = await tx
      .update(bookings)
      .set({ status: "cancelled", cancelledAt: now, cancelledBy: "staff", updatedAt: now, needsAttention: null })
      .where(and(eq(bookings.customerId, customerId), inArray(bookings.status, ["booked", "confirmed"]), gt(bookings.startsAt, now)))
      .returning({ id: bookings.id });
    if (upcoming.length) {
      await tx
        .update(bookingItems)
        .set({ active: false, blocksTime: false })
        .where(inArray(bookingItems.bookingId, upcoming.map((b) => b.id)));
    }

    if (allBookingIds.length) {
      // 2. No more messages, and links stop working.
      await tx
        .update(scheduledMessages)
        .set({ status: "skipped", lastError: "Customer data deleted" })
        .where(and(inArray(scheduledMessages.bookingId, allBookingIds), inArray(scheduledMessages.status, ["pending", "failed", "needs_check"])));
      await tx.delete(actionTokens).where(inArray(actionTokens.bookingId, allBookingIds));
    }

    // 3. Erase message contents and phone numbers.
    await tx.update(messageLog).set({ body: null, toPhone: null }).where(eq(messageLog.customerId, customerId));

    // 4. Anonymise the customer.
    await tx
      .update(customers)
      .set({ name: DELETED_NAME, phone: null, optedOutAt: now, deletedAt: now })
      .where(eq(customers.id, customerId));

    return { cancelledBookings: upcoming.length };
  });
}
