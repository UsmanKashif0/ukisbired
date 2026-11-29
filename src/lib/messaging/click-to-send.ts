/**
 * MODE A – CLICK-TO-SEND (free): staff send each message from their own
 * WhatsApp. The Reminders screen lists what's due; tapping "Send" builds the
 * message, marks it as sent, logs it, and opens WhatsApp with the text ready.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { bookings, customers, messageLog, reminderRules, scheduledMessages } from "@/lib/db/schema";
import { waNumber } from "@/lib/phone";
import { BookingError } from "@/lib/booking/errors";
import { composeMessage } from "./compose";

export interface StaffMessageRow {
  id: string;
  kind: "booking_received" | "reminder";
  minutesBefore: number | null;
  status: string;
  sendAt: Date;
  lastError: string | null;
  bookingId: string;
  bookingStartsAt: Date;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
}

function baseQuery(db: DbOrTx) {
  return db
    .select({
      id: scheduledMessages.id,
      kind: scheduledMessages.kind,
      minutesBefore: reminderRules.minutesBefore,
      status: scheduledMessages.status,
      sendAt: scheduledMessages.sendAt,
      lastError: scheduledMessages.lastError,
      bookingId: bookings.id,
      bookingStartsAt: bookings.startsAt,
      customerId: customers.id,
      customerName: customers.name,
      customerPhone: customers.phone,
    })
    .from(scheduledMessages)
    .innerJoin(bookings, eq(bookings.id, scheduledMessages.bookingId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .leftJoin(reminderRules, eq(reminderRules.id, scheduledMessages.reminderRuleId));
}

const activeBooking = (now: Date) =>
  and(inArray(bookings.status, ["booked", "confirmed"]), gt(bookings.startsAt, now), isNull(customers.optedOutAt));

/** Everything the Reminders screen shows. */
export async function listStaffMessages(db: DbOrTx, businessId: string, now = new Date()) {
  const in24h = new Date(now.getTime() + 24 * 3600_000);
  const [due, problems, upcoming, sent] = await Promise.all([
    baseQuery(db)
      .where(and(eq(scheduledMessages.businessId, businessId), eq(scheduledMessages.status, "pending"), lte(scheduledMessages.sendAt, now), activeBooking(now)))
      .orderBy(asc(bookings.startsAt))
      .limit(100),
    baseQuery(db)
      .where(and(eq(scheduledMessages.businessId, businessId), inArray(scheduledMessages.status, ["failed", "needs_check"]), activeBooking(now)))
      .orderBy(asc(bookings.startsAt))
      .limit(50),
    baseQuery(db)
      .where(and(eq(scheduledMessages.businessId, businessId), eq(scheduledMessages.status, "pending"), gt(scheduledMessages.sendAt, now), lte(scheduledMessages.sendAt, in24h), activeBooking(now)))
      .orderBy(asc(scheduledMessages.sendAt))
      .limit(100),
    db
      .select({
        id: messageLog.id,
        createdAt: messageLog.createdAt,
        channel: messageLog.channel,
        status: messageLog.status,
        body: messageLog.body,
        error: messageLog.error,
        customerName: customers.name,
      })
      .from(messageLog)
      .leftJoin(customers, eq(customers.id, messageLog.customerId))
      .where(eq(messageLog.businessId, businessId))
      .orderBy(desc(messageLog.createdAt))
      .limit(30),
  ]);
  return { due, problems, upcoming, sent };
}

/** Number shown on the Today screen banner. */
export async function countDueMessages(db: DbOrTx, businessId: string, now = new Date()) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(scheduledMessages)
    .innerJoin(bookings, eq(bookings.id, scheduledMessages.bookingId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(scheduledMessages.businessId, businessId),
        inArray(scheduledMessages.status, ["pending", "failed", "needs_check"]),
        lte(scheduledMessages.sendAt, now),
        activeBooking(now),
      ),
    );
  return row.n;
}

/**
 * Staff tapped "Send on WhatsApp": build the message, mark it sent, log it,
 * and return the wa.me link that opens WhatsApp with the text filled in.
 * The row is locked while we do this, so a double tap can't log it twice.
 */
export async function prepareClickToSend(db: Db, businessId: string, messageId: string, appUrl: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const [message] = await tx
      .select()
      .from(scheduledMessages)
      .where(and(eq(scheduledMessages.id, messageId), eq(scheduledMessages.businessId, businessId)))
      .for("update");
    if (!message) throw new BookingError("NOT_FOUND", "Message not found");
    if (!["pending", "failed", "needs_check"].includes(message.status)) {
      throw new BookingError("INVALID_STATUS_CHANGE", "This message was already sent or skipped");
    }

    const composed = await composeMessage(tx, message.id, appUrl, now);
    if (!composed.ok) {
      await tx.update(scheduledMessages).set({ status: "skipped", lastError: composed.reason }).where(eq(scheduledMessages.id, message.id));
      throw new BookingError("INVALID_STATUS_CHANGE", `Not sent: ${composed.reason}`);
    }

    await tx.update(scheduledMessages).set({ status: "sent", sentAt: now, lastError: null }).where(eq(scheduledMessages.id, message.id));
    await tx.insert(messageLog).values({
      businessId,
      customerId: composed.customerId,
      bookingId: composed.bookingId,
      scheduledMessageId: message.id,
      channel: "whatsapp_click",
      toPhone: composed.to,
      body: composed.body,
      status: "sent",
      createdAt: now,
    });
    return {
      url: `https://wa.me/${waNumber(composed.to)}?text=${encodeURIComponent(composed.body)}`,
      body: composed.body,
    };
  });
}

/** Staff decided this message isn't needed (e.g. they already spoke to the customer). */
export async function skipMessage(db: DbOrTx, businessId: string, messageId: string) {
  const updated = await db
    .update(scheduledMessages)
    .set({ status: "skipped", lastError: "Skipped by staff" })
    .where(
      and(
        eq(scheduledMessages.id, messageId),
        eq(scheduledMessages.businessId, businessId),
        inArray(scheduledMessages.status, ["pending", "failed", "needs_check"]),
      ),
    )
    .returning({ id: scheduledMessages.id });
  if (updated.length === 0) throw new BookingError("NOT_FOUND", "Message not found or already handled");
}
