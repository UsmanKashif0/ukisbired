"use server";
/**
 * SERVER ACTIONS for Settings. Same rules as the dashboard actions:
 * login check, input validation, friendly errors. After a change that can
 * affect bookings, the result says how many upcoming bookings were flagged.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/actions";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema";
import { updateBusinessSettings } from "@/lib/settings/business";
import { createPlan, setTaxRate, updatePlan } from "@/lib/members/memberships";
import { createService, updateService } from "@/lib/settings/services";
import { createResource, setResourceServices, setWorkingHours, updateResource } from "@/lib/settings/staff";
import { addTimeOff, deleteTimeOff } from "@/lib/settings/time-off";

const uuid = z.string().uuid();
const refresh = () => revalidatePath("/dashboard", "layout");
/** Employees get "Only the gym owner can do this" (see runAction). */
const OWNER_ONLY = { ownerOnly: true };

export async function saveBusinessAction(input: {
  name: string;
  phone?: string;
  address?: string;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  slotStepMinutes: number;
}) {
  return runAction(async ({ business }) => {
    await updateBusinessSettings(getDb(), business.id, input);
    refresh();
    return null;
  }, OWNER_ONLY);
}

// --- Staff -----------------------------------------------------------------

export async function createStaffAction(input: { name: string; title?: string }) {
  return runAction(async ({ business }) => {
    const row = await createResource(getDb(), business.id, input);
    refresh();
    return { id: row.id };
  }, OWNER_ONLY);
}

export async function updateStaffAction(id: string, input: { name: string; title?: string; active: boolean }) {
  return runAction(async ({ business }) => {
    const result = await updateResource(getDb(), business.id, uuid.parse(id), input);
    refresh();
    return result;
  }, OWNER_ONLY);
}

export async function setStaffServicesAction(id: string, serviceIds: string[]) {
  return runAction(async ({ business }) => {
    const result = await setResourceServices(getDb(), business.id, uuid.parse(id), z.array(uuid).parse(serviceIds));
    refresh();
    return result;
  }, OWNER_ONLY);
}

export async function setHoursAction(id: string, ranges: { weekday: number; start: string; end: string }[]) {
  return runAction(async ({ business }) => {
    const parsed = z
      .array(z.object({ weekday: z.number().int(), start: z.string(), end: z.string() }))
      .max(28)
      .parse(ranges);
    const result = await setWorkingHours(getDb(), business.id, uuid.parse(id), parsed);
    refresh();
    return result;
  }, OWNER_ONLY);
}

// --- Services --------------------------------------------------------------

const serviceSchema = z.object({
  name: z.string(),
  durationMinutes: z.coerce.number(),
  pricePkr: z.union([z.coerce.number(), z.null()]).optional(),
  bookableOnline: z.boolean(),
  active: z.boolean(),
});

export async function createServiceAction(input: z.input<typeof serviceSchema>) {
  return runAction(async ({ business }) => {
    const row = await createService(getDb(), business.id, serviceSchema.parse(input));
    refresh();
    return { id: row.id };
  }, OWNER_ONLY);
}

export async function updateServiceAction(id: string, input: z.input<typeof serviceSchema>) {
  return runAction(async ({ business }) => {
    await updateService(getDb(), business.id, uuid.parse(id), serviceSchema.parse(input));
    refresh();
    return null;
  }, OWNER_ONLY);
}

// --- Time off --------------------------------------------------------------

export async function addTimeOffAction(input: {
  resourceId: string | null;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  reason?: string;
}) {
  return runAction(async ({ business }) => {
    const parsed = z
      .object({
        resourceId: uuid.nullable(),
        startDate: z.string(),
        endDate: z.string(),
        allDay: z.boolean(),
        startTime: z.string().optional(),
        endTime: z.string().optional(),
        reason: z.string().max(200).optional(),
      })
      .parse(input);
    const { flagged } = await addTimeOff(getDb(), business.id, parsed);
    refresh();
    return { flagged };
  }, OWNER_ONLY);
}

export async function deleteTimeOffAction(id: string) {
  return runAction(async ({ business }) => {
    const result = await deleteTimeOff(getDb(), business.id, uuid.parse(id));
    refresh();
    return result;
  }, OWNER_ONLY);
}

// --- Needs attention -------------------------------------------------------

/** "I've told the customer": removes the warning from a CANCELLED booking. */
export async function dismissAttentionAction(bookingId: string) {
  return runAction(async ({ business }) => {
    await getDb()
      .update(bookings)
      .set({ needsAttention: null })
      .where(
        and(
          eq(bookings.id, uuid.parse(bookingId)),
          eq(bookings.businessId, business.id),
          eq(bookings.status, "cancelled"),
          isNotNull(bookings.needsAttention),
        ),
      );
    refresh();
    return null;
  });
}

// --- Membership plans ------------------------------------------------------

const planSchema = z.object({
  name: z.string(),
  durationMonths: z.coerce.number(),
  pricePkr: z.coerce.number(),
  people: z.coerce.number().optional(),
  active: z.boolean().optional(),
});

export async function createPlanAction(input: { name: string; durationMonths: number; pricePkr: number; people: number }) {
  return runAction(async ({ business }) => {
    const row = await createPlan(getDb(), business.id, planSchema.parse(input));
    refresh();
    return { id: row.id };
  }, OWNER_ONLY);
}

export async function updatePlanAction(id: string, input: { name: string; durationMonths: number; pricePkr: number; people: number; active: boolean }) {
  return runAction(async ({ business }) => {
    await updatePlan(getDb(), business.id, uuid.parse(id), planSchema.parse(input));
    refresh();
    return null;
  }, OWNER_ONLY);
}

/** Tax on memberships, as a percentage ("16", "17.5", "0" = no tax). Future sales only. */
export async function setTaxRateAction(percent: string) {
  return runAction(async ({ business }) => {
    const bp = await setTaxRate(getDb(), business.id, z.string().max(10).parse(percent));
    refresh();
    return { taxRateBp: bp };
  }, OWNER_ONLY);
}
