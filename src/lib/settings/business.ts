/**
 * Business details and booking rules. The booking-link name (slug) is not
 * editable here, because changing it would break links already shared on
 * Instagram and WhatsApp.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";
import { SettingsError } from "./errors";

export const SLOT_STEPS = [5, 10, 15, 20, 30, 60] as const;

export interface BusinessSettingsInput {
  name: string;
  phone?: string;
  address?: string;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  slotStepMinutes: number;
}

export async function updateBusinessSettings(db: Db, businessId: string, input: BusinessSettingsInput) {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) throw new SettingsError("Business name must be 2–80 characters");
  const phone = input.phone?.trim().slice(0, 30) || null;
  const address = input.address?.trim().slice(0, 160) || null;

  const minNotice = Number(input.minNoticeMinutes);
  if (!Number.isInteger(minNotice) || minNotice < 0 || minNotice > 7 * 24 * 60) {
    throw new SettingsError("Minimum notice must be between 0 minutes and 7 days");
  }
  const maxDays = Number(input.maxAdvanceDays);
  if (!Number.isInteger(maxDays) || maxDays < 1 || maxDays > 365) {
    throw new SettingsError("Customers can book between 1 and 365 days ahead");
  }
  const step = Number(input.slotStepMinutes);
  if (!SLOT_STEPS.includes(step as (typeof SLOT_STEPS)[number])) throw new SettingsError("Choose a valid time-slot gap");

  const [row] = await db
    .update(businesses)
    .set({ name, phone, address, minNoticeMinutes: minNotice, maxAdvanceDays: maxDays, slotStepMinutes: step })
    .where(eq(businesses.id, businessId))
    .returning();
  if (!row) throw new SettingsError("Business not found");
  return row;
}
