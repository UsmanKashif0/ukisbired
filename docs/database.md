# The database in plain English

All tables live in one Postgres database. Every table that belongs to a business has a
`business_id` column, so one database can serve many clients without mixing their data.
The full definitions are in [`src/lib/db/schema.ts`](../src/lib/db/schema.ts), with comments.

## Time rules

- Every moment (a booking start, a reminder send time) is stored in **UTC**.
- It is converted to the business's time zone (`Asia/Karachi`, UTC+5) only when it is
  shown to a person, or when a person types a time in.
- Weekly working hours are different. "Mon 10:00–14:00" is a repeating wall-clock time,
  so it is stored as **minutes after local midnight** (10:00 = 600, 14:00 = 840).

## Tables

| Table | What it holds |
|---|---|
| `businesses` | One row per client. Its booking-link name (`slug`), type (always gym), time zone, minimum booking notice, how far ahead people can book, and messaging mode. |
| `admin_users` | The **one** login for each business. Passwords are stored only as a scrypt hash, never as the password itself. |
| `admin_sessions` | Who is logged in. Only a hash of each login cookie is stored. |
| `resources` | Trainers: who teaches classes and personal training sessions. |
| `services` | What can be booked, with a duration and price. `kind = class` means a group class with a capacity. `bookable_online = false` hides it from the public page (gym classes are phone-only). |
| `resource_services` | Which resource does which service. |
| `working_hours` | Weekly hours per resource. Several rows on one day = a split shift. |
| `time_off` | Leave and holidays. No resource set = the whole business is closed. |
| `class_sessions` | One occurrence of a class (e.g. Yoga, Mon 7:00, 20 spots). A class closes automatically when every seat is taken. |
| `customers` | Name and phone (always `+923XXXXXXXXX`). It also records whether they replied STOP, and whether the owner deleted their data. **No medical or other notes.** |
| `bookings` | One visit by one customer, with its status (booked → confirmed → arrived → completed, or no-show / cancelled). All of a customer's bookings together are their history. |
| `booking_items` | The actual time blocks inside a booking. A booking normally has one item. The engine also supports several back-to-back items in one booking. |
| `reminder_rules` | When to remind, e.g. 1440 minutes (24 h) and 120 minutes (2 h) before. |
| `message_templates` | Each business's editable message text, with `{customer_name}`-style placeholders. |
| `scheduled_messages` | Every message the system plans to send, with its send time and status. The reminder job works from this table. |
| `message_log` | Every message actually sent or attempted: who, what, when, and the result. |
| `action_tokens` | The secret codes inside customer links. Only a hash is stored. Each code works for one booking and expires when the appointment starts. |
| `rate_limits` | Counters that stop spam bookings. |

## Rules the database enforces itself

These rules hold even if the app code had a bug.

1. **No double booking.** An `EXCLUDE` rule on `booking_items` refuses two active
   appointments for the same resource whose times overlap. Back-to-back bookings
   (10:00–10:30 and 10:30–11:00) are fine. Cancelled items stop counting, so their slot
   can be booked again.
2. **No duplicate reminders.** `scheduled_messages` has a unique `(booking_id, dedupe_key)`.
   The key includes the reminder rule and the appointment time, so the same reminder can
   only exist once, however many times the job runs.
3. **One customer per phone number per business.**
4. **Row-level security is on for every table**, with no policies. This blocks Supabase's
   automatic public API from reading any of the data. The app connects as the database
   owner and isn't affected.

## Deleting a customer's data

The owner can delete a customer. Their name and phone number are wiped (`deleted_at` is set),
and so are the texts of the messages sent to them. The anonymous booking rows stay, so the
reports keep the right totals.
