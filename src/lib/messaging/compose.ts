/**
 * Turns a planned message into the actual text for one customer:
 * fills in the template and creates a fresh secure link for the booking.
 * If the message shouldn't go out any more, says why instead.
 */
import { and, asc, eq } from "drizzle-orm";
import type { DbOrTx } from "@/lib/db/client";
import { bookingItems, bookings, businesses, customers, messageTemplates, resources, scheduledMessages, services } from "@/lib/db/schema";
import { actionLink, createActionToken } from "@/lib/security/action-tokens";
import { formatLocalDate, formatLocalTime } from "@/lib/time";
import { DEFAULT_TEMPLATES } from "./default-templates";
import { renderTemplate, type TemplateValues } from "./templates";

export type Composed =
  | {
      ok: true;
      to: string;
      body: string;
      /** Which kind of message (WhatsApp API providers send a matching pre-approved template). */
      templateKey: string;
      /** The filled-in values, for providers that need them separately. */
      values: TemplateValues;
      businessId: string;
      bookingId: string;
      customerId: string;
    }
  | { ok: false; reason: string };

export async function composeMessage(db: DbOrTx, scheduledMessageId: string, appUrl: string, now = new Date()): Promise<Composed> {
  const [row] = await db
    .select({ message: scheduledMessages, booking: bookings, customer: customers, business: businesses })
    .from(scheduledMessages)
    .innerJoin(bookings, eq(bookings.id, scheduledMessages.bookingId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .innerJoin(businesses, eq(businesses.id, scheduledMessages.businessId))
    .where(eq(scheduledMessages.id, scheduledMessageId));
  if (!row) return { ok: false, reason: "Message not found" };
  const { message, booking, customer, business } = row;

  // Re-check at send time: things may have changed since the message was planned.
  if (booking.status !== "booked" && booking.status !== "confirmed") return { ok: false, reason: `Booking is ${booking.status.replace("_", "-")}` };
  if (booking.startsAt <= now) return { ok: false, reason: "The appointment has already started" };
  if (customer.optedOutAt) return { ok: false, reason: "Customer opted out of messages" };
  if (!customer.phone) return { ok: false, reason: "No phone number" };

  const items = await db
    .select({ service: services.name, staff: resources.name })
    .from(bookingItems)
    .innerJoin(services, eq(services.id, bookingItems.serviceId))
    .innerJoin(resources, eq(resources.id, bookingItems.resourceId))
    .where(eq(bookingItems.bookingId, booking.id))
    .orderBy(asc(bookingItems.startsAt));
  const [template] = await db
    .select({ body: messageTemplates.body })
    .from(messageTemplates)
    .where(and(eq(messageTemplates.businessId, business.id), eq(messageTemplates.key, message.templateKey)));

  const token = await createActionToken(db, booking);
  const values: TemplateValues = {
    customer_name: customer.name.split(" ")[0], // first name feels friendlier
    service: items.map((i) => i.service).join(" + "),
    staff: [...new Set(items.map((i) => i.staff))].join(" & "),
    date: formatLocalDate(booking.startsAt, business.timezone),
    time: formatLocalTime(booking.startsAt, business.timezone),
    business_name: business.name,
    business_phone: business.phone ?? "",
    link: actionLink(appUrl, token),
  };
  const body = renderTemplate(template?.body ?? DEFAULT_TEMPLATES[message.templateKey] ?? DEFAULT_TEMPLATES.reminder_soon, values);
  return {
    ok: true,
    to: customer.phone,
    body,
    templateKey: message.templateKey,
    values,
    businessId: business.id,
    bookingId: booking.id,
    customerId: customer.id,
  };
}
