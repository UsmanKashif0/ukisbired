"use server";
/** Server actions for messages: send via WhatsApp (click-to-send), skip, opt-outs, message settings. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/actions";
import { getDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { prepareClickToSend, skipMessage } from "@/lib/messaging/click-to-send";
import { deleteCustomerData } from "@/lib/customers/delete-data";
import { resetTemplate, saveTemplate, setCustomerOptOut, setMessagingMode, setReminderTimes } from "@/lib/messaging/settings";

const uuid = z.string().uuid();
const refresh = () => revalidatePath("/dashboard", "layout");
/** Employees get "Only the gym owner can do this" (see runAction). */
const OWNER_ONLY = { ownerOnly: true };

/** Returns the wa.me link to open; the message is marked as sent and logged. */
export async function sendViaWhatsAppAction(messageId: string) {
  return runAction(async ({ business }) => {
    const result = await prepareClickToSend(getDb(), business.id, uuid.parse(messageId), env().APP_URL);
    refresh();
    return { url: result.url };
  });
}

export async function skipMessageAction(messageId: string) {
  return runAction(async ({ business }) => {
    await skipMessage(getDb(), business.id, uuid.parse(messageId));
    refresh();
    return null;
  });
}

export async function setOptOutAction(customerId: string, optedOut: boolean) {
  return runAction(async ({ business }) => {
    await setCustomerOptOut(getDb(), business.id, uuid.parse(customerId), Boolean(optedOut));
    refresh();
    return null;
  });
}

export async function saveTemplateAction(key: string, body: string) {
  return runAction(async ({ business }) => {
    await saveTemplate(getDb(), business.id, z.string().max(40).parse(key), z.string().max(2000).parse(body));
    refresh();
    return null;
  }, OWNER_ONLY);
}

export async function resetTemplateAction(key: string) {
  return runAction(async ({ business }) => {
    await resetTemplate(getDb(), business.id, z.string().max(40).parse(key));
    refresh();
    return null;
  }, OWNER_ONLY);
}

export async function setReminderTimesAction(minutes: number[]) {
  return runAction(async ({ business }) => {
    const result = await setReminderTimes(getDb(), business.id, z.array(z.number().int()).max(10).parse(minutes));
    refresh();
    return result;
  }, OWNER_ONLY);
}

export async function setMessagingModeAction(mode: string) {
  return runAction(async ({ business }) => {
    await setMessagingMode(getDb(), business.id, z.enum(["click_to_send", "automated"]).parse(mode));
    refresh();
    return null;
  }, OWNER_ONLY);
}

/** Privacy: erase a customer's personal data (keeps anonymous booking counts). */
export async function deleteCustomerAction(customerId: string) {
  return runAction(async ({ business }) => {
    const result = await deleteCustomerData(getDb(), business.id, uuid.parse(customerId));
    refresh();
    return result;
  }, OWNER_ONLY);
}
