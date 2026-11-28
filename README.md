# Bookings & Reminders

Appointment booking and no-show reminder system for clinics, salons and gyms in Pakistan.

> 🚧 Work in progress. This README is completed in the final milestone.

## Run it locally (Windows, no Docker)

1. Install **Node.js 22 LTS** from <https://nodejs.org>.
2. Create two free projects at <https://supabase.com>: one for development (`booking-dev`)
   and one for tests (`booking-test`). Tests **wipe** their database, so never point
   them at real data.
3. In each project: **Project Settings → Database → Connection string → Transaction pooler**,
   copy the URL and put in your password.
4. In this folder, copy `.env.example` to `.env.local` and paste the two URLs.
5. Install, create the tables, and load the demo data:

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

Tests also run automatically on GitHub after every push (see `.github/workflows/test.yml`).

## Privacy

This system stores only a customer's **name, phone number and appointment details**.
It does **not** store medical details, diagnoses or notes, and must not be used to.
