# Bookings & Reminders

Appointment booking and no-show reminder system for clinics, salons and gyms in Pakistan.

> 🚧 Work in progress. This README is completed in the final milestone.

## Run it locally (Windows, no Docker)

1. Install **Node.js 22 LTS** from <https://nodejs.org> and **Git** from <https://git-scm.com>.
2. Create a free project at <https://supabase.com>. Choose a database password made of letters and
   numbers only.
3. Click **Connect** at the top of the project and copy the **Transaction pooler** connection string
   (port 6543). Put your password where it says `[YOUR-PASSWORD]`. Don't use "Direct connection":
   it often doesn't work on home internet in Pakistan.
4. In this folder, copy `.env.example` to `.env.local` (`copy .env.example .env.local` in Command
   Prompt), then paste the connection string as `DATABASE_URL`.
5. Install, create the tables, load the demo data and start the app (one command at a time):

   ```bash
   npm install
   npm run db:migrate
   npm run seed:demo
   npm run dev
   ```

6. Open <http://localhost:3000/api/health>. You should see `{"ok":true,"database":"connected"}`.

## Demo mode

`npm run seed:demo` creates three demo businesses with fake customers and about 5 weeks
of bookings (4 weeks back, 1 week ahead). It's safe to re-run: it rebuilds only these three
demo businesses and never touches real ones.

| Business | Booking link | Login |
|---|---|---|
| Demo Family Clinic | `/book/demo-clinic` | `admin@demo-clinic.test` |
| Demo Glow Salon | `/book/demo-salon` | `admin@demo-salon.test` |
| Demo Iron Fitness | `/book/demo-gym` | `admin@demo-gym.test` |

The password is `DEMO_PASSWORD` from `.env.local`, or `demo12345` if that is empty.
All demo phone numbers are fake (`0300-0001xxx` style), so don't send messages to them.

## Public booking page (for customers)

Every business gets a link like **`https://your-app.com/book/demo-salon`**. You'll find it, with
Copy and WhatsApp buttons, at the top of **Settings**. Put it in the Instagram bio, WhatsApp status
and Google profile.

Customers pick a service (salons can pick several), a staff member or "any available", a day and a
free time, then enter their name and mobile number. They don't need an account.

- **Only genuinely free times are shown.** The page follows the online rules from Settings: minimum
  notice, how far ahead, and the time-slot gap. Phone-only services and gym classes are hidden; a
  note tells customers to call for classes.
- **Two people can't book the same slot.** The second person sees "Sorry, that time was just booked"
  and the list of times reloads.
- **Spam protection:**
  1. A hidden "honeypot" field that real people never see, but bots fill in.
  2. A signed timing ticket. The form must be open at least 3 seconds, and tickets older than
     12 hours are refused. It's signed with `APP_SECRET`.
  3. Rate limits: 10 booking attempts per hour per IP address, 6 per day per phone number, and
     200 time lookups per 10 minutes per IP address.
  4. At most 3 upcoming online bookings per phone number.
  5. Optional **Cloudflare Turnstile** "I'm human" check. It's free, and switches on when
     `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set.

## Staff dashboard

Open <http://localhost:3000> and sign in (demo: `admin@demo-clinic.test` / `demo12345`).
It's designed for phones:

| Tab | What it does |
|---|---|
| **Today** | The day's appointments in time order, with quick buttons: Confirm, Arrived, Done, No-show, Cancel. Use ‹ › for other days, and the chips to filter by staff member. |
| **Week** | Seven days at a glance. Tap a day to open it. |
| **New** (+) | Phone and walk-in bookings. Type the phone number first: a returning customer's name fills in automatically, and staff are warned if they often don't show up. Pick a service, staff member, day and one of the free times, then Save. |
| **Classes** | (Gyms only.) Class sessions with seats left. Tap a class to add members. Full classes close automatically. |
| **Customers** | Search by phone (any format, even partial) or name, and see each customer's full booking history. |

Customers with 2 or more no-shows get a ⚠ warning. They are only flagged, never blocked.

**Login security:** there is one login per business. Passwords are stored as scrypt hashes, and
the login cookie is `httpOnly` and lasts 30 days. Logging out ends the session straight away.
After 10 wrong passwords in 15 minutes, that email is locked out for 15 minutes.

## Settings (⚙ in the top bar)

| Screen | What you can do |
|---|---|
| **Business details** | Name, phone, address, and online booking rules: minimum notice, how many days ahead people can book, and the gap between start times. |
| **Staff & working hours** | Add staff, choose which services each person does, and set their weekly hours. Split shifts (e.g. 10–2 and 5–9) are supported, with a "Copy to all days" shortcut. Untick **Active** when someone leaves; their history is kept. |
| **Services** | Add and edit services: length, price, and whether customers can book them online. Choose **Group class** for gym classes. |
| **Time off & holidays** | Leave for one person, or the whole business closed (Eid, public holidays). It can be full days or a few hours. |
| **Class timetable** | (When you have class services.) Add a class that repeats weekly. Weeks where the trainer is already busy are skipped and listed. To change a class's spots or cancel it, open the class from the Classes tab. |

Staff and services are never deleted, only deactivated, so past bookings and reports stay correct.

### "Needs attention": bookings affected by changes

Suppose you change working hours, add time off, deactivate someone, or remove a service from someone.
The app then re-checks **every upcoming booking**. Bookings that no longer fit are **not** moved or
cancelled automatically, because a person should call the customer first. Instead they get a warning,
e.g. "Dr. Ayesha Khan is on leave at this time (Sick). Please call the customer to reschedule". The
Today screen shows a banner linking to the **Needs attention** list.

- The warning **clears itself** once the problem is gone: the booking is moved, the time off is
  removed, or the hours are restored.
- **Cancelling a class** cancels its members' bookings (so they get no reminders) and lists them under
  Needs attention. Tap **"✓ Customer told"** once you've told each one.

## Messages & reminders

**What gets sent.** Every booking gets a **confirmation message** straight away (walk-ins don't),
plus **reminders 24 hours and 2 hours before**. You can change the reminder times under
Settings › Messages. Each message includes the customer's personal one-tap link to confirm, cancel
or reschedule.

- A reminder that would already be too late when the booking is made is simply not planned: a
  booking made 1 hour ahead gets no 24-hour reminder.
- Moving a booking replaces its reminders with ones for the new time. Cancelling stops them.

**Two ways to send** (Settings › Messages):

| Mode | How it works | Cost |
|---|---|---|
| **Click-to-send** (default) | Due messages appear on the **Messages** screen, with a green banner on Today. Tap **Send on WhatsApp** and WhatsApp opens with the text ready; it's marked as sent. **Skip** if it isn't needed. | Free |
| **Automatic** | The reminder job sends messages through the provider set by `MESSAGE_PROVIDER`: `console` (test), `whatsapp_cloud` (Meta, using pre-approved templates) or `twilio_sms`. Anything that fails shows on the Messages screen to send by hand. See **[docs/messaging-providers.md](docs/messaging-providers.md)** for setup, and for what to check about prices and approval first. | Provider charges |

- **Editing messages:** each message type can be edited, with a live preview. The `{customer_name}`,
  `{service}`, `{staff}`, `{date}`, `{time}`, `{business_name}`, `{business_phone}` and `{link}`
  placeholders are filled in automatically. `{link}` must stay in every message.
- **STOP / opt-outs:**
  - **Click-to-send:** replies go to the receptionist's WhatsApp. If a customer writes STOP, open
    their profile and tap **Stop messages**. All their unsent messages are cancelled, and nothing
    more is planned for them.
  - **Automatic WhatsApp:** STOP replies arrive through the webhook and opt the number out
    automatically.
  - **Anyone:** customers can also tap "Stop messages from us" on their link page.
- **Message log:** every message (who, what, when, how, sent or failed) is in the log. See "Recently
  sent" on the Messages screen, and each customer's profile.

### The customer's link (confirm · cancel · reschedule)

Every message contains a personal link like `https://your-app.com/b/<code>`. It opens a simple page,
with no login, where the customer can:

- **"Yes, I'll be there"**: the booking becomes **Confirmed** on the dashboard.
- **Change the time**: pick a new free time for the same services, with the same or another staff
  member. The old slot is freed and the new one taken in a single step. New reminders are planned
  and the booking counts as confirmed.
- **Cancel my booking**: the slot becomes free for others straight away, and reminders stop.
  Staff see "cancelled by customer".
- **Stop messages from us**: the opt-out, the same as staff tapping "Stop messages".

**Link security:**
- The code is 32 random bytes, so it can't be guessed. Only a scrambled (hashed) copy is stored.
- Each link works for **one booking only**: every action starts from the code, never from a booking
  number sent by the browser.
- It stops working when the appointment starts.
- Repeated tries with wrong codes from one internet connection are blocked.
- The page is hidden from search engines and doesn't pass the link on to other websites.

### How the reminder job works

The job (`src/lib/messaging/job.ts`) runs every few minutes when a scheduler calls
`/api/cron/reminders` with the header `Authorization: Bearer <CRON_SECRET>`. You can also run it
yourself with `npm run reminders:run`. Each run:

1. **Crash recovery.** A message stuck in "sending" for over 10 minutes means the server died
   mid-send. It becomes **"needs check"** and appears on the Messages screen. It is **never resent
   automatically**: a missed message is better than a double one.
2. **Tidy up.** Messages for appointments that have already started are marked as too late.
3. **Claim.** For "Automatic" businesses, due messages are switched from `pending` to `sending` in one
   database statement (`FOR UPDATE SKIP LOCKED`). Two runs at the same moment can never claim the same
   message.
4. **Send and record.** Each message goes to the provider, then it's marked `sent` or `failed` and
   logged.

**No duplicates, ever.** Each planned message has a unique key (booking, rule and appointment time),
so the same reminder can't be planned twice. Claiming means it can't be sent twice. The tests prove
this, including three job runs at the same moment and a crash mid-send.

**Setting up the scheduler:** this is covered in the deployment guide (Milestone 10). In short, use
Vercel Cron (Pro plan) or a free pinging service like cron-job.org, every 5 minutes. The endpoint is
safe to call as often as you like.

## Reports (📊 in the top bar)

The numbers that show a client the product works, for 7, 30 or 90 days, this month or last month:

- **Slots recovered**: cancelled slots that someone else rebooked, with their estimated value in
  rupees (the sum of service prices). This is the headline number.
- **Confirmation rate**, **cancellation rate** and **no-show rate**, each compared with the previous
  period of the same length (▲/▼, "better" or "worse").
- **Bookings per day** (per week for 90 days), with hover or tap details and a table view.
- **Where bookings come from** (online, phone, walk-in), and each staff member's bookings and
  no-show rate.

Exactly how each number is calculated is written at the bottom of the page. Past bookings that
staff never marked as arrived or no-show are flagged, because they can't count towards the
no-show rate.

## Privacy: deleting a customer's data

On a customer's profile, the owner can tap **Delete this customer's data** and type DELETE to
confirm. This:

- erases their name, phone number and the text of messages sent to them;
- cancels their upcoming bookings, so those slots free up;
- disables their links.

Past bookings stay as **anonymous** numbers, so reports remain correct. If the same phone number
books again later, it starts as a new customer.

## How booking works (the booking engine)

All booking logic lives in [`src/lib/booking/`](src/lib/booking/index.ts):

- **Free slots** = working hours − time off − existing bookings − classes the staff member teaches
  − minimum notice. Online customers only ever see slots that pass all of these checks.
- **No double booking:** the app checks first, and the database refuses overlaps as a final guard.
  If two people book the same slot at the same moment, one gets it and the other sees
  "Sorry, that time was just booked".
- **Reschedule** frees the old slot and takes the new one in a single transaction:
  if the new time fails, the old booking stays exactly as it was.
- **Gym classes** lock the class while a seat is being taken, so a class can never go over
  capacity. Full classes close automatically, and a cancellation reopens a seat.
- **Online rules** (minimum notice, how far ahead, 15-minute grid) apply to customers.
  Staff can book walk-ins "now", up to 30 minutes late.

## Database

See [docs/database.md](docs/database.md) for a plain-English tour of every table.

## Run the tests

```bash
npm test
```

There are two kinds of tests:

| Files | What they test | Needs a database? |
|---|---|---|
| `tests/*.test.ts` | Phone numbers, time zones, slot maths | No |
| `tests/*.db.test.ts` | Bookings, double-booking races, login, settings, spam protection | Yes |

- **Without `TEST_DATABASE_URL`:** only the first group runs, and you'll see a note saying the
  database tests were skipped. That's fine for everyday use.
- **To run everything:** create a **second** free Supabase project and put its connection string in
  `TEST_DATABASE_URL`. Tests **empty** this database, so never use your real one; the tests refuse
  to run if both settings point at the same database.
- **GitHub always runs every test** after every push (see `.github/workflows/test.yml`), and fails
  if the database tests can't run.

## Privacy

This system stores only a customer's **name, phone number and appointment details**.
It does **not** store medical details, diagnoses or notes, and must not be used to.
