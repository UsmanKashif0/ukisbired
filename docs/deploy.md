# Deploying to the internet (Vercel + Supabase)

This takes about 30–45 minutes the first time. You'll end up with:

- a **live website** on Vercel, at `https://your-project.vercel.app` or your own domain;
- a **production database** on Supabase, separate from the one you use on your laptop;
- a **scheduler** that runs the reminder job every 5 minutes.

> **Plans and cost:** Vercel's free (Hobby) plan is for personal, non-commercial use only, and its
> scheduled jobs run only once a day. Once real clients pay you, move to **Vercel Pro** (about
> $20/month). Supabase's free plan **pauses a project after about a week without activity**; for
> clients use **Supabase Pro** (about $25/month, never pauses, includes backups). One deployment
> serves all your clients. Check both companies' current prices before quoting.

---

## 1. Create the production database (Supabase)

1. At <https://supabase.com>, click **New project**. Name it e.g. `bookings-prod`, pick the region
   closest to Pakistan (e.g. Mumbai), and choose a password of **letters and numbers only**.
2. When it's ready, click **Connect** and copy the **Session pooler** connection string (host
   `…pooler.supabase.com`, port `5432`). Put your password in place of `[YOUR-PASSWORD]`. Copy the
   string exactly rather than typing it: the server name (`aws-0-…` or `aws-1-…`) differs between
   projects. Don't use "Transaction pooler" (port 6543), which can make pages hang with this app.
3. **Create the tables.** On your PC, in the project folder, run this in **Command Prompt** (one
   line; replace the part in quotes with your connection string):

   ```bash
   set "DATABASE_URL=postgresql://postgres.xxxx:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" && npm run db:migrate
   ```

   You should see `✅ Database is up to date`. The `set` only lasts for this Command Prompt window,
   so your `.env.local` (your laptop database) is untouched.

## 2. Put the website on Vercel

1. At <https://vercel.com>, sign in with GitHub and click **Add New → Project**. Choose your
   repository. Vercel detects Next.js automatically.
2. Before clicking Deploy, open **Environment Variables** and add:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the **production** Session pooler string from step 1 |
   | `APP_URL` | `https://your-project.vercel.app` (or your domain later), with no slash at the end |
   | `APP_SECRET` | a long random value (see below) |
   | `CRON_SECRET` | another, different long random value |
   | `MESSAGE_PROVIDER` | `console` (keep this until you set up automatic WhatsApp/SMS) |

   Make each random value on your PC with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Optional extras: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (the "I'm human"
   check), and the WhatsApp or Twilio settings from
   [messaging-providers.md](messaging-providers.md).
3. Click **Deploy**. When it finishes, open `https://your-project.vercel.app/api/health`. You should
   see `"database":"connected"`, and under `checks` every item should be `true`.
4. Optional, for speed: in Vercel go to **Settings → Functions → Function Region** and pick the
   region closest to your Supabase database (e.g. Mumbai).

## 3. Add your first real client

On your PC, in Command Prompt, point at the **production** database and run the business creator
(use your real `APP_URL`, so the printed links are right):

```bash
set "DATABASE_URL=postgresql://...production..." && set "APP_URL=https://your-project.vercel.app" && npm run business:create
```

Answer the questions. It prints the client's **booking link**, **login email** and a generated
**password**. Give these to the owner. They then add staff, services and hours under ⚙ Settings.

If an owner forgets their password:

```bash
set "DATABASE_URL=postgresql://...production..." && npm run business:set-password -- owner@example.com
```

## 4. Run the reminder job every 5 minutes

The job lives at `https://your-site/api/cron/reminders`. It only works with the header
`Authorization: Bearer <CRON_SECRET>`, and calling it extra times is harmless. Choose a main
scheduler, and also turn on the free backup.

**Option A: cron-job.org (free, works on any Vercel plan). Recommended to start.**

1. Sign up at <https://cron-job.org> and click **Create cronjob**.
2. URL: `https://your-project.vercel.app/api/cron/reminders`. Schedule: **every 5 minutes**.
3. Under **Advanced → Headers**, add `Authorization` with the value `Bearer YOUR_CRON_SECRET`.
4. Save, click **Test run**, and check you get a `200` response with `"ok":true`.

**Option B: Vercel Cron (Pro plan only).** Create a file `vercel.json` in the project folder:

```json
{ "crons": [{ "path": "/api/cron/reminders", "schedule": "*/5 * * * *" }] }
```

Commit and push it. Vercel sends the `Authorization: Bearer <CRON_SECRET>` header automatically.
⚠ On the free Hobby plan a 5-minute schedule makes the deploy **fail** (Hobby allows once a day),
so only add this file once you're on Pro. Vercel has said cron jobs will move to a newer
"Schedules" feature, so check their docs if the setup looks different.

**Backup: GitHub Actions (free, already included).** The workflow
`.github/workflows/reminders.yml` calls the job every 30 minutes. Turn it on by adding two
repository secrets in GitHub (**Settings → Secrets and variables → Actions**): `APP_URL` and
`CRON_SECRET`. GitHub can run these late when it's busy, and pauses them after 60 days without a
commit, which is why it's only a backup.

## 5. Optional: your own domain

In Vercel go to **Settings → Domains** and add e.g. `bookings.yourname.pk`, following the DNS
instructions. Then change `APP_URL` to the new address and **redeploy**. Links in messages use
`APP_URL`.

## 6. A separate demo site (for showing prospects)

Don't load demo data into your clients' database. Make a second Supabase project (for example
`bookings-demo`) and, ideally, a second Vercel project pointing at it. Then load the demo with a
password only you know:

```bash
set "DATABASE_URL=postgresql://...demo..." && set "DEMO_PASSWORD=SomethingOnlyYouKnow1" && npm run db:migrate && npm run seed:demo
```

## 7. Updating the live site

- Every push to GitHub's `main` branch **redeploys automatically**.
- When an update changes the database (new files in the `drizzle/` folder), run
  `npm run db:migrate` against the **production** database, as in step 1. Do this **before**
  pushing.
- GitHub runs all the tests on every push. If the "Tests" check is red, fix it before relying on
  that version.

## Checklist

- [ ] `/api/health` shows `database: connected` and every check is `true`
- [ ] You can log in as a client on your phone
- [ ] The public booking link works from a phone that isn't logged in
- [ ] cron-job.org shows a successful run every 5 minutes, and the GitHub backup secrets are set
- [ ] A test booking appears on the Messages screen, and the link in the message opens
- [ ] On Vercel Pro and Supabase Pro once clients are paying
