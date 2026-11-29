/**
 * THE REMINDER JOB – runs every few minutes (called by a scheduler hitting
 * /api/cron/reminders, or by `npm run reminders:run`).
 *
 * What one run does:
 *   1. Crash recovery: any message stuck in "sending" for over 10 minutes
 *      (the server died mid-send) becomes "needs_check". We NEVER re-send it
 *      automatically – a missed message is better than a double message.
 *      Staff see it on the Reminders screen and can send it by hand.
 *   2. Tidy up: planned messages whose appointment has already started are
 *      marked "skipped" (too late to be useful).
 *   3. For businesses in AUTOMATED mode, CLAIM due messages: in one database
 *      statement their status changes "pending" -> "sending". `FOR UPDATE
 *      SKIP LOCKED` means two runs at the same moment can never claim the
 *      same message, so running the job twice can't double-send.
 *   4. Send each claimed message through the provider, then record the result
 *      ("sent" or "failed") and write it to the message log.
 *
 * Businesses in CLICK-TO-SEND mode are left alone: their due messages wait on
 * the Reminders screen for staff to tap.
 */
import { and, eq, lt, sql } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { bookings, messageLog, scheduledMessages } from "@/lib/db/schema";
import { composeMessage } from "./compose";
import type { MessageProvider } from "./providers";

export const STUCK_AFTER_MINUTES = 10;
export const BATCH_SIZE = 25; // small batches so each run finishes quickly

export interface JobResult {
  markedNeedsCheck: number;
  expired: number;
  claimed: number;
  sent: number;
  failed: number;
  skipped: number;
}

export async function runReminderJob(
  db: Db,
  opts: { provider: MessageProvider; appUrl: string; now?: Date; batchSize?: number },
): Promise<JobResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const result: JobResult = { markedNeedsCheck: 0, expired: 0, claimed: 0, sent: 0, failed: 0, skipped: 0 };

  // 1. Crash recovery
  const stuck = await db
    .update(scheduledMessages)
    .set({ status: "needs_check", lastError: "Sending was interrupted – please check whether the customer got it" })
    .where(
      and(
        eq(scheduledMessages.status, "sending"),
        lt(scheduledMessages.claimedAt, new Date(now.getTime() - STUCK_AFTER_MINUTES * 60_000)),
      ),
    )
    .returning({ id: scheduledMessages.id });
  result.markedNeedsCheck = stuck.length;

  // 2. Too late: the appointment already started
  const expired = await db.execute<{ id: string }>(sql`
    UPDATE ${scheduledMessages} SET status = 'skipped', last_error = 'Too late – the appointment had started'
    WHERE status = 'pending'
      AND booking_id IN (SELECT id FROM ${bookings} WHERE starts_at <= ${nowIso}::timestamptz)
    RETURNING id`);
  result.expired = expired.length;

  // 3. Claim due messages for automated businesses (atomic, skip rows another run holds)
  const claimed = await db.execute<{ id: string }>(sql`
    UPDATE scheduled_messages SET status = 'sending', claimed_at = ${nowIso}::timestamptz
    WHERE id IN (
      SELECT s.id FROM scheduled_messages s
      JOIN businesses b ON b.id = s.business_id
      WHERE s.status = 'pending' AND s.send_at <= ${nowIso}::timestamptz AND b.messaging_mode = 'automated'
      ORDER BY s.send_at
      LIMIT ${opts.batchSize ?? BATCH_SIZE}
      FOR UPDATE OF s SKIP LOCKED
    )
    RETURNING id`);
  result.claimed = claimed.length;

  // 4. Send them one by one
  for (const { id } of claimed) {
    const composed = await composeMessage(db, id, opts.appUrl, now);
    if (!composed.ok) {
      await db.update(scheduledMessages).set({ status: "skipped", lastError: composed.reason }).where(eq(scheduledMessages.id, id));
      result.skipped++;
      continue;
    }

    let outcome: Awaited<ReturnType<MessageProvider["send"]>>;
    try {
      outcome = await opts.provider.send({ to: composed.to, body: composed.body, templateKey: composed.templateKey, values: composed.values });
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : "Unknown error" };
    }

    await db.transaction(async (tx) => {
      await tx
        .update(scheduledMessages)
        .set(outcome.ok ? { status: "sent", sentAt: now, lastError: null } : { status: "failed", lastError: outcome.error.slice(0, 300) })
        .where(eq(scheduledMessages.id, id));
      await tx.insert(messageLog).values({
        businessId: composed.businessId,
        customerId: composed.customerId,
        bookingId: composed.bookingId,
        scheduledMessageId: id,
        channel: opts.provider.channel,
        toPhone: composed.to,
        body: composed.body,
        status: outcome.ok ? "sent" : "failed",
        providerMessageId: outcome.ok ? (outcome.providerMessageId ?? null) : null,
        error: outcome.ok ? null : outcome.error.slice(0, 300),
        createdAt: now,
      });
    });
    if (outcome.ok) result.sent++;
    else result.failed++;
  }
  return result;
}
