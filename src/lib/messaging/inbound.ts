/**
 * INCOMING messages (automatic mode with the WhatsApp Cloud API).
 *
 * When a customer replies "STOP" (or "band karo", "بند", …), Meta sends our
 * webhook a notification and we opt that phone number out of ALL messages,
 * at every business using this app (the WhatsApp number is shared, so this is
 * the safe choice).
 *
 * Security: Meta signs every notification with your App Secret
 * (header X-Hub-Signature-256). We refuse anything without a valid signature.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { customers } from "@/lib/db/schema";
import { normalizePkPhone } from "@/lib/phone";
import { setCustomerOptOut } from "./settings";

/** Checks Meta's "sha256=<hex>" signature over the exact raw request body. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const STOP_WORDS = ["stop", "unsubscribe", "stop messages", "band", "band karo", "band kro", "بند", "بند کرو", "بند کریں"];

/** Is this reply an opt-out request? (Whole message only, so "don't stop" isn't one.) */
export function isStopMessage(text: string): boolean {
  const cleaned = text.trim().toLowerCase().replace(/[.!؟?\s]+$/u, "").replace(/\s+/g, " ");
  return STOP_WORDS.includes(cleaned);
}

/** Pulls { from, text } out of a WhatsApp webhook payload. */
export function extractInboundTexts(payload: unknown): { from: string; text: string }[] {
  const out: { from: string; text: string }[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries as { changes?: { value?: { messages?: { from?: string; type?: string; text?: { body?: string } }[] } }[] }[]) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        if (m.type === "text" && m.from && m.text?.body) out.push({ from: m.from, text: m.text.body });
      }
    }
  }
  return out;
}

/** Opt a phone number out everywhere. Returns how many customer records were updated. */
export async function optOutPhoneEverywhere(db: Db, rawPhone: string, now = new Date()) {
  const phone = normalizePkPhone(rawPhone.startsWith("+") ? rawPhone : `+${rawPhone}`);
  if (!phone.ok) return 0;
  const matches = await db.select({ id: customers.id, businessId: customers.businessId, optedOutAt: customers.optedOutAt }).from(customers).where(eq(customers.phone, phone.e164));
  let updated = 0;
  for (const c of matches) {
    if (c.optedOutAt) continue;
    await setCustomerOptOut(db, c.businessId, c.id, true, now);
    updated++;
  }
  return updated;
}

/** Handles one verified webhook payload. Returns how many STOP requests were processed. */
export async function handleWhatsAppWebhook(db: Db, payload: unknown, now = new Date()) {
  let stops = 0;
  for (const { from, text } of extractInboundTexts(payload)) {
    if (isStopMessage(text)) {
      await optOutPhoneEverywhere(db, from, now);
      stops++;
    }
  }
  return { stops };
}
