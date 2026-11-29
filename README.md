# Bookings & Reminders

**Appointment booking and no-show reminders for clinics, salons and gyms in Pakistan.**

Small businesses take bookings by phone, WhatsApp and Instagram, write them in a notebook, and
lose money when customers forget to turn up. This app:

1. **Makes booking easy.** It gives each business a public booking link, and a quick
   phone/walk-in booking screen for the receptionist.
2. **Reminds customers automatically.** A confirmation, plus reminders 24 h and 2 h before (you can
   change the times). Messages go out from the receptionist's WhatsApp in one tap (free), or
   automatically through WhatsApp or SMS.
3. **Lets customers confirm, cancel or reschedule with one tap.** Each message has a personal link,
   and no app or login is needed.
4. **Frees cancelled slots for rebooking.** The **Reports** page shows how many cancelled slots were
   rebooked, and what they were worth in rupees.

One system works for **clinics** (doctors, fixed slots), **salons** (several services per visit,
chosen stylists) and **gyms** (group classes with a capacity, plus 1-on-1 sessions). It's
configured per business; there are no separate versions. It's built for a receptionist on a
phone.

**Docs:** [Deploying](docs/deploy.md) · [WhatsApp/SMS providers](docs/messaging-providers.md) ·
[Database tables explained](docs/database.md)

**Tech:** Next.js 16 (TypeScript) · PostgreSQL (Supabase) · Drizzle ORM · Tailwind CSS · Vitest.
Times are stored in UTC and shown in Pakistan time (Asia/Karachi).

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

6. Open <http://localhost:3000/api/health>. You should see `"database":"connected"`. Then open
   <http://localhost:3000> and log in with a demo account (below).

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

## Deploying

See **[docs/deploy.md](docs/deploy.md)** for step-by-step instructions. In short:

1. Create a production Supabase project and run `npm run db:migrate` against it.
2. Import the GitHub repo into Vercel and set the environment variables listed below.
3. Point a scheduler (cron-job.org every 5 minutes, or Vercel Cron on Pro) at
   `/api/cron/reminders`, and add the GitHub backup secrets.
4. Check `/api/health` on the live site.

## Environment variables

Copy `.env.example` to `.env.local` on your PC. On Vercel, set the same names under
Project › Settings › Environment Variables. **Never commit `.env.local`**: it's ignored by git on
purpose.

| Variable | Needed | What it's for |
|---|---|---|
| `DATABASE_URL` | Always | Postgres connection string (Supabase "Transaction pooler") |
| `APP_URL` | Always | The site's public address, used in booking links and message links |
| `APP_SECRET` | Live site | Signs the booking form's anti-bot ticket. Long and random. |
| `CRON_SECRET` | Live site | Password for `/api/cron/reminders`. Long and random. |
| `MESSAGE_PROVIDER` | Optional | `console` (default, test), `whatsapp_cloud` or `twilio_sms`, for Automatic mode |
| `WHATSAPP_*`, `TWILIO_*` | Optional | Provider settings. See [docs/messaging-providers.md](docs/messaging-providers.md). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional | Cloudflare "I'm human" check on the booking page |
| `TEST_DATABASE_URL` | Optional | A separate database for the database tests (they empty it) |
| `DEMO_PASSWORD` | Optional | Password for the demo logins created by `npm run seed:demo` |

`/api/health` on any deployment shows yes/no checks for the important ones. It never shows their
values.

## Adding a new business (a new client)

Run these against the database the client will use: production, or your laptop database for
testing.

```bash
npm run business:create
```

It asks for the business name, type (clinic/salon/gym), booking link name, the owner's login email,
and optionally phone and address. It creates the business with its single login, default reminders
(24 h + 2 h) and default messages, then prints the **booking link**, **login** and a generated
**password**. You can also pass everything in one line:

```bash
npm run business:create -- --name "Glow Salon" --type salon --email owner@glowsalon.pk --phone "0300-1234567"
```

The owner then logs in and sets things up under **⚙ Settings**: staff and working hours, then
services, then message wording. Settings also shows the booking link to share.

Forgot password? `npm run business:set-password -- owner@glowsalon.pk` sets a new one, shows it
once, and logs them out everywhere.

## Switching messaging modes

Open **⚙ Settings › Messages & reminders › How messages are sent**:

- **Click-to-send (free, default):** due messages wait on the **Messages** screen; each tap opens
  WhatsApp with the text ready.
- **Automatic:** the reminder job sends messages through `MESSAGE_PROVIDER`. Set up the provider
  first ([docs/messaging-providers.md](docs/messaging-providers.md)). With the default `console`
  provider, messages are only printed in the server log, so customers receive nothing.

Each business chooses its own mode, and you can switch back at any time.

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

## Project structure

```
src/
  app/                    pages and API routes (Next.js App Router)
    book/[slug]/          public booking page
    b/[token]/            customer's confirm / cancel / reschedule page
    dashboard/            staff screens: today, week, bookings, customers, classes,
                          messages, reports, settings
    api/cron/reminders/   the reminder job's web address
    api/webhooks/whatsapp/ incoming WhatsApp messages (STOP)
  lib/
    booking/              the booking engine: availability, create/cancel/reschedule, classes
    messaging/            planning, templates, the reminder job, click-to-send, providers
    reports/              report numbers
    settings/             staff, services, hours, time off, timetable, "needs attention"
    public/               online booking and customer links (spam protection)
    auth/ security/       login, sessions, tokens, rate limits
    db/                   database tables (schema.ts) and connection
  components/             shared UI pieces
drizzle/                  database migrations (SQL)
scripts/                  seed-demo, migrate, create-business, set-password, run-reminders
tests/                    automated tests (*.db.test.ts need a test database)
docs/                     deployment, providers, database explained
```

## Extending it later

It's built so these can be added without rewriting what's there:

- **Online deposits (JazzCash / Easypaisa):** add a `payments` table linked to `bookings`, a
  `lib/payments/` module with one provider interface (like `lib/messaging/providers/`), and a
  "pay deposit" step on the public booking page before `createOnlineBooking`.
- **Re-booking campaigns:** customer history and the message log already exist. A campaign is a new
  message type in `scheduled_messages` plus a template. Marketing messages need customer opt-in,
  and WhatsApp charges more for them.
- **White-label for several clients:** every table is already separated by `business_id`. Add a
  logo and colours to `businesses`, and optionally look the business up by custom domain in
  `src/proxy.ts`.

## Privacy

- **Only the minimum is stored:** a customer's **name**, **mobile number** and **appointment
  details** (date, service, staff, status), plus a log of the reminder messages sent to them.
- **No medical information.** There are no fields for medical details, diagnoses, symptoms or
  notes, and clinics must not put such information in names or anywhere else. This is a booking
  tool, not a patient record.
- **Deleting data:** owners can erase a customer's personal data at any time (see "Privacy:
  deleting a customer's data" above).
- **Opt-outs:** customers can stop messages from their link page, by replying STOP (automatic
  WhatsApp), or by asking staff.
- **Secrets stay out of the code:** passwords are stored only as scrypt hashes, and login cookies
  and customer links only as SHA-256 hashes. Secrets live in environment variables, never in git.
