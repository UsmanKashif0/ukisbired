/**
 * DEMO MODE: `npm run seed:demo`
 *
 * Creates three realistic demo businesses with fake customers and about
 * 5 weeks of bookings (4 weeks in the past, 1 week ahead), so you can show
 * the dashboard and reports to prospective clients.
 *
 *   Demo Family Clinic   /book/demo-clinic   login: admin@demo-clinic.test
 *   Demo Glow Salon      /book/demo-salon    login: admin@demo-salon.test
 *   Demo Iron Fitness    /book/demo-gym      login: admin@demo-gym.test
 *   Password for all three: DEMO_PASSWORD from .env.local, or "demo12345".
 *
 * Safe to re-run: it deletes ONLY these three demo businesses and rebuilds
 * them. Real businesses are never touched.
 *
 * All phone numbers are fake (0300-00xxxxx style). Don't send messages to them.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { createBusinessWithDefaults } from "@/lib/business/setup";
import { createDb, type Db } from "@/lib/db/client";
import {
  bookingItems,
  bookings,
  businesses,
  classSessions,
  customers,
  messageLog,
  reminderRules,
  resourceServices,
  resources,
  scheduledMessages,
  services,
  workingHours,
} from "@/lib/db/schema";
import { DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";
import { planMessageRows } from "@/lib/messaging/schedule";
import { renderTemplate } from "@/lib/messaging/templates";
import { addDays, addMinutes, formatLocalDate, formatLocalTime, hhmmToMinute, localToUtc, localToday, weekdayOf } from "@/lib/time";

const TZ = "Asia/Karachi";
const PAST_DAYS = 28;
const FUTURE_DAYS = 7;
const PASSWORD = process.env.DEMO_PASSWORD || "demo12345";

// ---------------------------------------------------------------------------
// A tiny random number generator with a fixed seed, so the demo looks the
// same every time you run it (only the dates move with "today").
// ---------------------------------------------------------------------------
let seed = 20261128;
function rand() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const chance = (p: number) => rand() < p;
const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const between = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));

// ---------------------------------------------------------------------------
// Fake customers
// ---------------------------------------------------------------------------
const FIRST = [
  "Ahmed", "Ali", "Hassan", "Bilal", "Usama", "Hamza", "Fahad", "Zain", "Saad", "Omar",
  "Ayesha", "Fatima", "Hira", "Sana", "Maryam", "Zainab", "Amna", "Iqra", "Mahnoor", "Noor",
  "Kashif", "Imran", "Danish", "Rabia", "Sadia", "Areeba", "Taha", "Hammad", "Laiba", "Anum",
];
const LAST = [
  "Khan", "Ahmed", "Malik", "Butt", "Chaudhry", "Sheikh", "Qureshi", "Raza", "Iqbal",
  "Hussain", "Mirza", "Siddiqui", "Javed", "Aslam", "Rana",
];

type Status = "booked" | "confirmed" | "arrived" | "completed" | "no_show" | "cancelled";

/** Statuses for appointments in the past: mostly completed, some no-shows/cancellations. */
function pastStatus(isRepeatOffender: boolean): Status {
  if (isRepeatOffender && chance(0.5)) return "no_show";
  const r = rand();
  if (r < 0.1) return "no_show";
  if (r < 0.22) return "cancelled";
  return "completed";
}

/** Statuses for upcoming appointments. */
function futureStatus(): Status {
  const r = rand();
  if (r < 0.08) return "cancelled";
  if (r < 0.5) return "confirmed";
  return "booked";
}

interface DemoBusinessSpec {
  slug: string;
  name: string;
  type: "clinic" | "salon" | "gym";
  phone: string;
  address: string;
  phonePrefix: string; // fake numbers: +92300 + prefix + 3 digits
  resources: { name: string; title: string; hours: Record<number, [string, string][]> }[];
  services: {
    name: string;
    minutes: number;
    price: number;
    by: number[]; // indexes into resources
    kind?: "appointment" | "class";
    capacity?: number;
    online?: boolean;
  }[];
  /** How full each resource's day is, 0..1 */
  fill: number;
}

// Helper: same hours on several weekdays. 0 = Sun ... 6 = Sat
function days(list: number[], ranges: [string, string][]) {
  return Object.fromEntries(list.map((d) => [d, ranges]));
}

const SPECS: DemoBusinessSpec[] = [
  {
    slug: "demo-clinic",
    name: "Demo Family Clinic",
    type: "clinic",
    phone: "042-00000000",
    address: "Main Boulevard, Gulberg, Lahore",
    phonePrefix: "0001",
    fill: 0.55,
    resources: [
      {
        name: "Dr. Ayesha Khan",
        title: "General Physician",
        // Split shift, common in Pakistani clinics: morning + evening
        hours: days([1, 2, 3, 4, 5, 6], [["10:00", "14:00"], ["17:00", "21:00"]]),
      },
      {
        name: "Dr. Bilal Ahmed",
        title: "Dentist",
        hours: days([1, 2, 3, 4, 5], [["16:00", "22:00"]]),
      },
    ],
    services: [
      { name: "General Consultation", minutes: 15, price: 2000, by: [0] },
      { name: "Follow-up Visit", minutes: 15, price: 1000, by: [0, 1] },
      { name: "Dental Check-up", minutes: 30, price: 3000, by: [1] },
    ],
  },
  {
    slug: "demo-salon",
    name: "Demo Glow Salon",
    type: "salon",
    phone: "0300-0000000",
    address: "MM Alam Road, Lahore",
    phonePrefix: "0002",
    fill: 0.5,
    resources: [
      { name: "Sana", title: "Senior Stylist", hours: days([0, 2, 3, 4, 5, 6], [["11:00", "20:00"]]) },
      { name: "Hira", title: "Beautician", hours: days([0, 2, 3, 4, 5, 6], [["12:00", "21:00"]]) },
      { name: "Kamran", title: "Stylist", hours: days([2, 3, 4, 5, 6], [["11:00", "19:00"]]) },
    ],
    services: [
      { name: "Haircut", minutes: 30, price: 1500, by: [0, 2] },
      { name: "Blow-dry", minutes: 30, price: 1200, by: [0, 1, 2] },
      { name: "Facial", minutes: 60, price: 3500, by: [1] },
      { name: "Manicure", minutes: 45, price: 2000, by: [1] },
      { name: "Hair Colour", minutes: 90, price: 6000, by: [0] },
    ],
  },
  {
    slug: "demo-gym",
    name: "Demo Iron Fitness",
    type: "gym",
    phone: "0321-0000000",
    address: "DHA Phase 5, Lahore",
    phonePrefix: "0003",
    fill: 0.35,
    resources: [
      {
        name: "Coach Ali",
        title: "Strength Trainer",
        hours: days([1, 2, 3, 4, 5, 6], [["07:00", "11:00"], ["17:00", "22:00"]]),
      },
      {
        name: "Coach Fatima",
        title: "Yoga & Fitness Trainer",
        hours: days([1, 2, 3, 4, 5, 6], [["07:00", "12:00"], ["16:00", "20:00"]]),
      },
    ],
    services: [
      { name: "Personal Training (1-on-1)", minutes: 60, price: 2500, by: [0, 1] },
      // Group classes: phone bookings only, so hidden from the public page
      { name: "Yoga Class", minutes: 60, price: 800, by: [1], kind: "class", capacity: 20, online: false },
      { name: "HIIT Class", minutes: 45, price: 800, by: [0], kind: "class", capacity: 15, online: false },
    ],
  },
];

/** Weekly class timetable for the demo gym: [service index, resource index, weekdays, start] */
const GYM_TIMETABLE: [number, number, number[], string][] = [
  [1, 1, [1, 3, 5], "07:00"], // Yoga Mon/Wed/Fri 7am with Coach Fatima
  [2, 0, [2, 4, 6], "18:00"], // HIIT Tue/Thu/Sat 6pm with Coach Ali
];

// ---------------------------------------------------------------------------

async function seedBusiness(db: Db, spec: DemoBusinessSpec) {
  const business = await createBusinessWithDefaults(db, {
    slug: spec.slug,
    name: spec.name,
    type: spec.type,
    phone: spec.phone,
    address: spec.address,
    adminEmail: `admin@${spec.slug}.test`,
    adminPassword: PASSWORD,
  });
  const businessId = business.id;

  // --- Staff/resources and their weekly hours ---
  const resourceRows = await db
    .insert(resources)
    .values(spec.resources.map((r, i) => ({ businessId, name: r.name, title: r.title, sortOrder: i })))
    .returning();

  await db.insert(workingHours).values(
    spec.resources.flatMap((r, i) =>
      Object.entries(r.hours).flatMap(([weekday, ranges]) =>
        ranges.map(([from, to]) => ({
          businessId,
          resourceId: resourceRows[i].id,
          weekday: Number(weekday),
          startMinute: hhmmToMinute(from),
          endMinute: hhmmToMinute(to),
        })),
      ),
    ),
  );

  // --- Services and who performs them ---
  const serviceRows = await db
    .insert(services)
    .values(
      spec.services.map((s, i) => ({
        businessId,
        name: s.name,
        kind: s.kind ?? "appointment",
        durationMinutes: s.minutes,
        pricePkr: s.price,
        defaultCapacity: s.capacity,
        bookableOnline: s.online ?? true,
        sortOrder: i,
      })),
    )
    .returning();

  await db.insert(resourceServices).values(
    spec.services.flatMap((s, si) =>
      s.by.map((ri) => ({ businessId, resourceId: resourceRows[ri].id, serviceId: serviceRows[si].id })),
    ),
  );

  // --- Customers (fake numbers) ---
  const customerRows = await db
    .insert(customers)
    .values(
      // ~250 customers so each visits a realistic 2-4 times in 5 weeks.
      Array.from({ length: 250 }, (_, i) => ({
        businessId,
        name: `${pick(FIRST)} ${pick(LAST)}`,
        phone: `+92300${spec.phonePrefix}${String(i).padStart(3, "0")}`,
      })),
    )
    .returning();
  // A few customers who keep not showing up, so the "repeat no-show" flag has something to show.
  const repeatOffenders = new Set(customerRows.slice(0, 3).map((c) => c.id));
  const regulars = customerRows.slice(0, 220); // the rest are new, only in gym classes

  const today = localToday(TZ);
  const now = new Date();

  const bookingRows: (typeof bookings.$inferInsert)[] = [];
  const itemRows: (typeof bookingItems.$inferInsert)[] = [];

  /** Adds one booking (with one or more back-to-back items) to the insert lists. */
  function addBooking(opts: {
    customerId: string;
    status: Status;
    items: { serviceId: string; resourceId: string; startsAt: Date; endsAt: Date; classSessionId?: string }[];
    recoveredFromBookingId?: string;
    createdAt?: Date;
  }) {
    const id = randomUUID();
    const startsAt = opts.items[0].startsAt;
    const endsAt = opts.items[opts.items.length - 1].endsAt;
    // Booked 2 hours to 6 days before the appointment (but never in the future).
    const createdAt =
      opts.createdAt ??
      new Date(Math.min(now.getTime(), startsAt.getTime() - between(2, 144) * 3600_000));
    const cancelled = opts.status === "cancelled";
    // Cancelled 1 hour before the appointment, or "just now" for upcoming ones.
    const cancelledAt = cancelled
      ? new Date(Math.max(createdAt.getTime(), Math.min(now.getTime(), startsAt.getTime() - 3600_000)))
      : null;
    bookingRows.push({
      id,
      businessId,
      customerId: opts.customerId,
      status: opts.status,
      source: pick(["online", "online", "phone", "phone", "walk_in"] as const),
      startsAt,
      endsAt,
      createdAt,
      updatedAt: createdAt,
      confirmedAt: ["confirmed", "arrived", "completed"].includes(opts.status) && chance(0.7) ? createdAt : null,
      cancelledAt,
      cancelledBy: cancelled ? pick(["customer", "customer", "staff"]) : null,
      recoveredFromBookingId: opts.recoveredFromBookingId,
    });
    for (const item of opts.items) {
      itemRows.push({
        businessId,
        bookingId: id,
        ...item,
        // Class seats never block time; cancelled appointments free their slot.
        blocksTime: !item.classSessionId && !cancelled,
        active: !cancelled,
      });
    }
    return { id, cancelledAt };
  }

  const appointmentServices = spec.services
    .map((s, i) => ({ ...s, row: serviceRows[i] }))
    .filter((s) => (s.kind ?? "appointment") === "appointment");

  // --- Class sessions (gym only), generated from the weekly timetable ---
  const sessionsByResourceDay = new Map<string, { start: number; end: number }[]>();
  let madeFullClass = false;
  if (spec.type === "gym") {
    for (let d = -PAST_DAYS; d <= FUTURE_DAYS; d++) {
      const date = addDays(today, d);
      for (const [si, ri, weekdays, start] of GYM_TIMETABLE) {
        if (!weekdays.includes(weekdayOf(date))) continue;
        const svc = spec.services[si];
        const startMin = hhmmToMinute(start);
        const startsAt = localToUtc(date, startMin, TZ);
        const [session] = await db
          .insert(classSessions)
          .values({
            businessId,
            serviceId: serviceRows[si].id,
            resourceId: resourceRows[ri].id,
            startsAt,
            endsAt: addMinutes(startsAt, svc.minutes),
            capacity: svc.capacity!,
          })
          .returning();
        const key = `${ri}:${date}`;
        sessionsByResourceDay.set(key, [
          ...(sessionsByResourceDay.get(key) ?? []),
          { start: startMin, end: startMin + svc.minutes },
        ]);

        // Fill the class with a realistic number of people.
        const isPast = startsAt < now;
        // Make the FIRST upcoming Yoga class completely full, to show "closes when full".
        const makeFull = !isPast && si === 1 && !madeFullClass;
        if (makeFull) madeFullClass = true;
        const seats = makeFull ? svc.capacity! : between(Math.floor(svc.capacity! * 0.3), svc.capacity! - 2);
        const attendees = [...customerRows].sort(() => rand() - 0.5).slice(0, seats);
        for (const c of attendees) {
          addBooking({
            customerId: c.id,
            // (no random cancellations in the full class, or it wouldn't be full)
            status: isPast ? pastStatus(repeatOffenders.has(c.id)) : makeFull ? "confirmed" : futureStatus(),
            items: [
              {
                serviceId: serviceRows[si].id,
                resourceId: resourceRows[ri].id,
                startsAt,
                endsAt: session.endsAt,
                classSessionId: session.id,
              },
            ],
          });
        }
      }
    }
  }

  // --- Appointments: walk through each resource's working day ---
  for (let d = -PAST_DAYS; d <= FUTURE_DAYS; d++) {
    const date = addDays(today, d);
    const weekday = weekdayOf(date);

    spec.resources.forEach((res, ri) => {
      const resourceId = resourceRows[ri].id;
      const canDo = appointmentServices.filter((s) => s.by.includes(ri));
      if (canDo.length === 0) return;
      const busyWithClasses = sessionsByResourceDay.get(`${ri}:${date}`) ?? [];

      for (const [from, to] of res.hours[weekday] ?? []) {
        let cursor = hhmmToMinute(from);
        const end = hhmmToMinute(to);

        while (cursor < end) {
          const svc = pick(canDo);
          // Salons: sometimes 2 services in one visit (e.g. Haircut + Blow-dry), back-to-back.
          const second =
            spec.type === "salon" && chance(0.25) ? pick(canDo.filter((s) => s !== svc)) : undefined;
          const total = svc.minutes + (second?.minutes ?? 0);
          const overlapsClass = busyWithClasses.some((c) => cursor < c.end && cursor + total > c.start);

          if (cursor + total > end || overlapsClass || !chance(spec.fill)) {
            cursor += 15; // leave this slot empty and move on
            continue;
          }

          const startsAt = localToUtc(date, cursor, TZ);
          const items = [{ serviceId: svc.row.id, resourceId, startsAt, endsAt: addMinutes(startsAt, svc.minutes) }];
          if (second) {
            const s2 = items[0].endsAt;
            items.push({ serviceId: second.row.id, resourceId, startsAt: s2, endsAt: addMinutes(s2, second.minutes) });
          }

          const isPast = startsAt < now;
          const customer = pick(regulars);
          const status = isPast ? pastStatus(repeatOffenders.has(customer.id)) : futureStatus();
          const original = addBooking({ customerId: customer.id, status, items });

          // About half of cancelled slots get rebooked by someone else = "slots recovered".
          // The new booking is made AFTER the cancellation (and before the appointment).
          if (original.cancelledAt && chance(0.5)) {
            const other = pick(regulars.filter((c) => c.id !== customer.id));
            const cancelledMs = original.cancelledAt.getTime();
            const latest = Math.min(now.getTime(), startsAt.getTime());
            if (latest > cancelledMs) {
              addBooking({
                customerId: other.id,
                status: isPast ? "completed" : "booked",
                items,
                recoveredFromBookingId: original.id,
                createdAt: new Date(cancelledMs + rand() * (latest - cancelledMs)),
              });
            }
          }
          cursor += total;
        }
      }
    });
  }

  // Insert in chunks (Postgres limits how many values one statement may have).
  for (let i = 0; i < bookingRows.length; i += 500) {
    await db.insert(bookings).values(bookingRows.slice(i, i + 500));
  }
  for (let i = 0; i < itemRows.length; i += 500) {
    await db.insert(bookingItems).values(itemRows.slice(i, i + 500));
  }

  // --- Messages for upcoming bookings, planned exactly as the real app does ---
  // (planned as of when each booking was made). Most messages that were due
  // have been "sent" by staff; a few are still waiting, so the Messages screen
  // has something to show in a demo.
  const rules = await db.select().from(reminderRules).where(eq(reminderRules.businessId, businessId));
  const serviceName = new Map(serviceRows.map((x) => [x.id, x.name]));
  const resourceName = new Map(resourceRows.map((x) => [x.id, x.name]));
  const customerById = new Map(customerRows.map((c) => [c.id, c]));
  const messageRows: (typeof scheduledMessages.$inferInsert)[] = [];
  const logRows: (typeof messageLog.$inferInsert)[] = [];
  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

  for (const b of bookingRows) {
    const startsAt = b.startsAt as Date;
    if (startsAt <= now || (b.status !== "booked" && b.status !== "confirmed")) continue;
    const planned = planMessageRows(
      { id: b.id!, businessId, customerId: b.customerId, startsAt, source: b.source },
      rules,
      b.createdAt as Date,
    );
    for (const m of planned) {
      const due = (m.sendAt as Date) <= now;
      const sent = due && chance(0.8);
      const id = randomUUID();
      // "sent" a few minutes after it was due, but never in the future
      const sentAt = new Date(Math.min(now.getTime(), addMinutes(m.sendAt as Date, between(1, 20)).getTime()));
      messageRows.push({ ...m, id, status: sent ? "sent" : "pending", sentAt: sent ? sentAt : null });
      if (sent) {
        const items = itemRows.filter((it) => it.bookingId === b.id);
        const customer = customerById.get(b.customerId)!;
        logRows.push({
          businessId,
          customerId: customer.id,
          bookingId: b.id,
          scheduledMessageId: id,
          channel: "whatsapp_click",
          toPhone: customer.phone,
          status: "sent",
          createdAt: sentAt,
          body: renderTemplate(DEFAULT_TEMPLATES[m.templateKey], {
            customer_name: customer.name.split(" ")[0],
            service: items.map((it) => serviceName.get(it.serviceId)).join(" + "),
            staff: [...new Set(items.map((it) => resourceName.get(it.resourceId)))].join(" & "),
            date: formatLocalDate(startsAt, TZ),
            time: formatLocalTime(startsAt, TZ),
            business_name: spec.name,
            business_phone: spec.phone,
            link: `${appUrl}/b/demo-link`, // demo history only – not a working link
          }),
        });
      }
    }
  }
  for (let i = 0; i < messageRows.length; i += 500) await db.insert(scheduledMessages).values(messageRows.slice(i, i + 500));
  for (let i = 0; i < logRows.length; i += 500) await db.insert(messageLog).values(logRows.slice(i, i + 500));

  return { business, bookings: bookingRows.length, messages: messageRows.length };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  const { db, sql } = createDb(url);
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  if (!process.env.DEMO_PASSWORD && !isLocal) {
    console.warn(
      "\n⚠  Using the default demo password (demo12345) on an ONLINE database.\n" +
        "   Anyone who knows it could log in to the demo businesses. Set DEMO_PASSWORD in .env.local\n" +
        "   for a public demo, and never load demo data into the database your real clients use.\n",
    );
  }

  try {
    // Remove old demo data (only the three demo slugs!).
    await db.delete(businesses).where(inArray(businesses.slug, SPECS.map((s) => s.slug)));

    for (const spec of SPECS) {
      const { business, bookings: count, messages } = await seedBusiness(db, spec);
      console.log(`✅ ${business.name.padEnd(20)} /book/${business.slug.padEnd(12)} ${count} bookings, ${messages} messages`);
    }
    console.log(`\nLogins: admin@demo-clinic.test, admin@demo-salon.test, admin@demo-gym.test`);
    console.log(`Password: ${process.env.DEMO_PASSWORD ? "(your DEMO_PASSWORD)" : PASSWORD}`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("❌ Seeding failed:", err);
  process.exit(1);
});
