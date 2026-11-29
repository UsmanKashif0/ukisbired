/**
 * Default message texts given to every new business. Owners can edit them
 * later in Settings. Keep them short and polite – they are read on phones.
 *
 * Available variables (filled in automatically):
 *   {customer_name} {service} {staff} {date} {time} {business_name} {business_phone} {link}
 * The wording avoids "today"/"tomorrow" because reminder times can be changed.
 */
export const DEFAULT_TEMPLATES: Record<string, string> = {
  booking_received:
    "Hi {customer_name}, your booking at {business_name} is set for {date} at {time} " +
    "({service} with {staff}). To confirm, cancel or reschedule, tap: {link}",
  reminder_day_before:
    "Reminder: Hi {customer_name}, you have {service} at {business_name} on {date} at {time}. " +
    "Please tap to confirm or cancel: {link}",
  reminder_soon:
    "Hi {customer_name}, see you soon! {service} at {business_name}, {date} at {time}. " +
    "Can't make it? Please cancel or reschedule here: {link}",
};

/** Default reminder schedule: 24 hours before and 2 hours before. */
export const DEFAULT_REMINDER_RULES = [
  { minutesBefore: 24 * 60, templateKey: "reminder_day_before" },
  { minutesBefore: 2 * 60, templateKey: "reminder_soon" },
];
