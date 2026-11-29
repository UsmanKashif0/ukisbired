/**
 * Message templates: filling in {variables} and checking edited templates.
 * Pure functions (no database), so they're easy to test and safe to use in
 * the browser for the live preview.
 */

export const TEMPLATE_VARIABLES = [
  "customer_name",
  "service",
  "staff",
  "date",
  "time",
  "business_name",
  "business_phone",
  "link",
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];
export type TemplateValues = Record<TemplateVariable, string>;

/** The three kinds of message, with names the owner understands. */
export const TEMPLATE_INFO: Record<string, { label: string; help: string }> = {
  booking_received: { label: "Booking confirmation", help: "Sent right after a booking is made." },
  reminder_day_before: { label: "Early reminder", help: "Used for reminders 6 hours or more before (default: 24 hours)." },
  reminder_soon: { label: "Last reminder", help: "Used for reminders less than 6 hours before (default: 2 hours)." },
};
export const TEMPLATE_KEYS = Object.keys(TEMPLATE_INFO);

/** Which template a reminder rule uses, based on how long before the appointment it goes out. */
export function templateKeyForReminder(minutesBefore: number): string {
  return minutesBefore >= 6 * 60 ? "reminder_day_before" : "reminder_soon";
}

export const MAX_TEMPLATE_LENGTH = 600;

/** Replaces {customer_name} etc. Unknown {words} are left untouched. */
export function renderTemplate(body: string, values: Partial<TemplateValues>): string {
  return body
    .replace(/\{([a-z_]+)\}/g, (match, name: string) =>
      (TEMPLATE_VARIABLES as readonly string[]).includes(name) ? (values[name as TemplateVariable] ?? "") : match,
    )
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Checks an edited template. Returns a friendly problem, or null if fine. */
export function validateTemplate(body: string): string | null {
  const text = (body ?? "").trim();
  if (text.length < 10) return "The message is too short";
  if (text.length > MAX_TEMPLATE_LENGTH) return `The message is too long (max ${MAX_TEMPLATE_LENGTH} characters)`;
  const unknown = [...text.matchAll(/\{([^}]*)\}/g)]
    .map((m) => m[1])
    .filter((name) => !(TEMPLATE_VARIABLES as readonly string[]).includes(name));
  if (unknown.length) return `Unknown variable: {${unknown[0]}}. Use one of: ${TEMPLATE_VARIABLES.map((v) => `{${v}}`).join(" ")}`;
  if (!text.includes("{link}")) return "Please keep {link} so customers can confirm or cancel with one tap";
  return null;
}

/** Example values for the live preview in Settings. */
export const SAMPLE_VALUES: TemplateValues = {
  customer_name: "Ayesha",
  service: "Personal Training",
  staff: "Coach Ali",
  date: "Mon, 30 Nov",
  time: "4:30 PM",
  business_name: "Iron Fitness",
  business_phone: "0300-1234567",
  link: "https://example.com/b/AbC123",
};
