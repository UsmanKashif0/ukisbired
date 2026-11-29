/**
 * Message settings: opt-outs, templates, reminder times and sending mode.
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { bookings, businesses, customers, messageTemplates, reminderRules, scheduledMessages } from "@/lib/db/schema";
import { SettingsError } from "@/lib/settings/errors";
import { DEFAULT_TEMPLATES } from "./default-templates";
import { scheduleMessagesForBooking, skipPendingForCustomer } from "./schedule";
import { TEMPLATE_KEYS, templateKeyForReminder, validateTemplate } from "./templates";

// ---------------------------------------------------------------------------
// Opt-outs ("STOP")
// ---------------------------------------------------------------------------

/**
 * Stop (or allow again) messages to a customer. Stopping cancels every
 * message not yet sent. Allowing again brings back reminders that were
 * cancelled only because of the opt-out (if they're still in the future).
 */
export async function setCustomerOptOut(db: Db, businessId: string, customerId: string, optedOut: boolean, now = new Date()) {
  return db.transaction(async (tx) => {
    const [customer] = await tx
      .update(customers)
      .set({ optedOutAt: optedOut ? now : null })
      .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId)))
      .returning();
    if (!customer) throw new SettingsError("Customer not found");

    if (optedOut) {
      await skipPendingForCustomer(tx, customerId);
    } else {
      const upcoming = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.customerId, customerId), inArray(bookings.status, ["booked", "confirmed"]), gt(bookings.startsAt, now)));
      if (upcoming.length) {
        await tx
          .update(scheduledMessages)
          .set({ status: "pending", lastError: null })
          .where(
            and(
              inArray(
                scheduledMessages.bookingId,
                upcoming.map((b) => b.id),
              ),
              eq(scheduledMessages.status, "skipped"),
              eq(scheduledMessages.lastError, "Customer opted out"),
              gt(scheduledMessages.sendAt, now),
            ),
          );
      }
    }
    return customer;
  });
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function saveTemplate(db: Db, businessId: string, key: string, body: string) {
  if (!TEMPLATE_KEYS.includes(key)) throw new SettingsError("Unknown message type");
  const problem = validateTemplate(body);
  if (problem) throw new SettingsError(problem);
  await db
    .insert(messageTemplates)
    .values({ businessId, key, body: body.trim() })
    .onConflictDoUpdate({ target: [messageTemplates.businessId, messageTemplates.key], set: { body: body.trim(), updatedAt: new Date() } });
}

export async function resetTemplate(db: Db, businessId: string, key: string) {
  if (!DEFAULT_TEMPLATES[key]) throw new SettingsError("Unknown message type");
  await saveTemplate(db, businessId, key, DEFAULT_TEMPLATES[key]);
}

// ---------------------------------------------------------------------------
// Reminder times
// ---------------------------------------------------------------------------

export const REMINDER_OPTIONS = [30, 60, 120, 180, 360, 720, 1440, 2880] as const;
export const MAX_REMINDERS = 3;

/**
 * Choose when reminders go out (e.g. [1440, 120] = 24 h and 2 h before).
 * Removed times: their unsent reminders are cancelled. New times: reminders
 * are planned for upcoming bookings too (where it isn't already too late).
 */
export async function setReminderTimes(db: Db, businessId: string, minutesList: number[], now = new Date()) {
  const wanted = [...new Set(minutesList.map(Number))];
  if (wanted.length > MAX_REMINDERS) throw new SettingsError(`Choose at most ${MAX_REMINDERS} reminder times`);
  if (wanted.some((m) => !(REMINDER_OPTIONS as readonly number[]).includes(m))) throw new SettingsError("Invalid reminder time");

  return db.transaction(async (tx) => {
    const existing = await tx.select().from(reminderRules).where(eq(reminderRules.businessId, businessId));

    for (const rule of existing) {
      const keep = wanted.includes(rule.minutesBefore);
      if (keep !== rule.active) {
        await tx.update(reminderRules).set({ active: keep }).where(eq(reminderRules.id, rule.id));
      }
      if (keep && !rule.active) {
        // Switched back on: bring back reminders that were cancelled when it was removed.
        await tx
          .update(scheduledMessages)
          .set({ status: "pending", lastError: null })
          .where(
            and(
              eq(scheduledMessages.reminderRuleId, rule.id),
              eq(scheduledMessages.status, "skipped"),
              eq(scheduledMessages.lastError, "Reminder time removed in Settings"),
              gt(scheduledMessages.sendAt, now),
            ),
          );
      }
      if (!keep) {
        await tx
          .update(scheduledMessages)
          .set({ status: "skipped", lastError: "Reminder time removed in Settings" })
          .where(and(eq(scheduledMessages.reminderRuleId, rule.id), eq(scheduledMessages.status, "pending")));
      }
    }
    const missing = wanted.filter((m) => !existing.some((r) => r.minutesBefore === m));
    if (missing.length) {
      await tx
        .insert(reminderRules)
        .values(missing.map((m) => ({ businessId, minutesBefore: m, templateKey: templateKeyForReminder(m) })));
    }

    // Plan the new reminder times for bookings that are already in the diary.
    const upcoming = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.businessId, businessId), inArray(bookings.status, ["booked", "confirmed"]), gt(bookings.startsAt, now)));
    let planned = 0;
    for (const b of upcoming) planned += (await scheduleMessagesForBooking(tx, b, now)).planned;
    return { planned };
  });
}

export async function setMessagingMode(db: Db, businessId: string, mode: "click_to_send" | "automated") {
  if (mode !== "click_to_send" && mode !== "automated") throw new SettingsError("Invalid mode");
  await db.update(businesses).set({ messagingMode: mode }).where(eq(businesses.id, businessId));
}
