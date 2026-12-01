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
| `businesses` | One row per client. Its booking-link name (`slug`), type (always gym), time zone, minimum booking notice, how far ahead people can book, messaging mode, and tax rate on memberships (`tax_rate_bp`: 1600 = 16%). |
| `admin_users` | Logins. Each business has exactly **one** `owner` (the database enforces this) and any number of `staff` (employee) logins, each with a name, an on/off switch and the last sign-in time. Passwords are stored only as a scrypt hash, never as the password itself. |
| `admin_sessions` | Who is logged in. Only a hash of each login cookie is stored. |
| `resources` | Trainers who run personal training sessions. |
| `services` | The kinds of personal training that can be booked, with a duration and price. `bookable_online = false` hides it from the public page (staff book it). |
| `resource_services` | Which resource does which service. |
| `working_hours` | Weekly hours per resource. Several rows on one day = a split shift. |
| `time_off` | Leave and holidays. No resource set = the whole business is closed. |
| `customers` | Name and phone (always `+923XXXXXXXXX`). It also records whether they replied STOP, whether the owner deleted their data, and any saved membership discount (% or Rs, with a short reason). **No medical or other notes.** |
| `bookings` | One visit by one customer, with its status (booked → confirmed → arrived → completed, or no-show / cancelled). All of a customer's bookings together are their history. |
| `booking_items` | The actual time blocks inside a booking. A booking normally has one item. The engine also supports several back-to-back items in one booking. |
| `reminder_rules` | When to remind, e.g. 1440 minutes (24 h) and 120 minutes (2 h) before. |
| `message_templates` | Each business's editable message text, with `{customer_name}`-style placeholders. |
| `scheduled_messages` | Every message the system plans to send, with its send time and status. The reminder job works from this table. |
| `message_log` | Every message actually sent or attempted: who, what, when, and the result. |
| `action_tokens` | The secret codes inside customer links. Only a hash is stored. Each code works for one booking and expires when the appointment starts. |
| `rate_limits` | Counters that stop spam bookings. |
| `membership_plans` | What the gym sells, e.g. Monthly (1 month), 3 Months, Yearly, each with a fee and how many people it covers (2 for a couple plan). Switched off, never deleted. |
| `memberships` | One paid-for period for one member (start and end dates, inclusive, Pakistan dates). The price is worked out and saved at sale: `price_pkr = list_price_pkr − discount_pkr + tax_pkr` (the database checks this adds up), with the tax rate used. Later changes to fees, discounts or tax never rewrite history. On a multi-person plan every person has a row with the same `group_id`; the payer's row holds the price and the others are Rs 0. "Expired" isn't stored: it simply means the end date has passed. |
| `payments` | Money a member paid, recorded by staff: amount, method (cash / bank / JazzCash / Easypaisa / other), date, note, and the membership it pays for. Receipt numbers count up per gym. Mistakes are voided, never deleted. |
| `check_ins` | One row per member per day they came in, with their membership and fee status at that moment. |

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
