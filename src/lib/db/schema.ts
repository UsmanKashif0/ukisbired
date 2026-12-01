/**
 * DATABASE TABLES
 * ===============
 * Written with Drizzle ORM: each `pgTable(...)` below is one Postgres table.
 * After changing this file run `npm run db:generate` to create a migration.
 *
 * Big rules this schema follows:
 * 1. Multi-business: every business-owned table has `business_id`, and every
 *    query in the app filters by it. One database can serve many clients.
 * 2. Times: every moment (`timestamp with time zone`) is stored in UTC.
 *    Weekly working hours are stored as "minutes after local midnight".
 * 3. Privacy: we store ONLY name, phone and appointment info. There are no
 *    notes or medical fields anywhere, on purpose.
 * 4. Some rules can't be expressed in Drizzle (the "no overlapping bookings"
 *    rule, row-level security). They live in a hand-written migration:
 *    drizzle/0001_constraints.sql.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Small helpers so every table looks the same
// ---------------------------------------------------------------------------
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const businessId = () =>
  uuid("business_id")
    .notNull()
    .references(() => businesses.id, { onDelete: "cascade" });

// ---------------------------------------------------------------------------
// Enums (fixed lists of allowed values)
// ---------------------------------------------------------------------------
// Older versions also supported clinics and salons; the app now only creates gyms.
// (The values stay in the database type: removing enum values in Postgres is risky.)
export const businessType = pgEnum("business_type", ["clinic", "salon", "gym"]);

/** click_to_send = staff tap a button that opens WhatsApp (free).
 *  automated     = the server sends through a provider (WhatsApp API / SMS). */
export const messagingMode = pgEnum("messaging_mode", ["click_to_send", "automated"]);

export const bookingStatus = pgEnum("booking_status", [
  "booked", // created, customer hasn't confirmed yet
  "confirmed", // customer tapped "Confirm"
  "arrived", // customer is at the business
  "completed", // visit finished
  "no_show", // customer didn't come
  "cancelled", // cancelled by customer or staff (slot is free again)
]);

export const bookingSource = pgEnum("booking_source", ["online", "phone", "walk_in"]);

export const messageKind = pgEnum("message_kind", ["booking_received", "reminder"]);

export const scheduledMessageStatus = pgEnum("scheduled_message_status", [
  "pending", // waiting for its send time
  "sending", // the reminder job is sending it right now
  "sent", // done
  "failed", // the provider said no (e.g. invalid number)
  "skipped", // not needed any more (booking cancelled, customer opted out...)
  "needs_check", // job crashed mid-send: staff should check, we never auto-resend
]);

export const messageChannel = pgEnum("message_channel", [
  "whatsapp_click", // Mode A: staff tapped a wa.me link
  "whatsapp_api", // Mode B: WhatsApp Business API provider
  "sms", // Mode B: SMS gateway
  "console", // Mode B: test provider that just prints messages
]);

export const messageLogStatus = pgEnum("message_log_status", ["sent", "failed"]);

// ---------------------------------------------------------------------------
// businesses: one row per client gym
// ---------------------------------------------------------------------------
export const businesses = pgTable("businesses", {
  id: id(),
  /** Used in the public link: /book/<slug>  e.g. /book/iron-fitness */
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  type: businessType("type").notNull(),
  /** Shown to customers in messages ("call us on ..."). */
  phone: text("phone"),
  address: text("address"),
  timezone: text("timezone").notNull().default("Asia/Karachi"),
  /** Customers can't book online less than this many minutes ahead. */
  minNoticeMinutes: integer("min_notice_minutes").notNull().default(60),
  /** How far ahead customers can book online. */
  maxAdvanceDays: integer("max_advance_days").notNull().default(30),
  /** Gap between offered start times on the booking page (15 = 10:00, 10:15, ...). */
  slotStepMinutes: integer("slot_step_minutes").notNull().default(15),
  messagingMode: messagingMode("messaging_mode").notNull().default("click_to_send"),
  /**
   * Tax added to membership prices, in hundredths of a percent ("basis points"):
   * 1600 = 16%, 1750 = 17.5%, 0 = no tax. Whole numbers avoid rounding surprises.
   */
  taxRateBp: integer("tax_rate_bp").notNull().default(1600),
  createdAt: createdAt(),
}, (t) => [check("businesses_tax_rate", sql`${t.taxRateBp} BETWEEN 0 AND 10000`)]);

// ---------------------------------------------------------------------------
// admin_users + admin_sessions: logins. Each gym has ONE owner, plus any
// number of employee logins the owner creates (role "staff").
// ---------------------------------------------------------------------------

/** owner = everything; staff = front desk only (no Settings, Reports, Finance, discounts or voids). */
export const userRole = pgEnum("user_role", ["owner", "staff"]);

export const adminUsers = pgTable("admin_users", {
  id: id(),
  businessId: businessId(),
  email: text("email").notNull().unique(),
  /** Never the real password: a salted scrypt hash (see src/lib/auth/password.ts). */
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull().default("owner"),
  /** Shown in the Employees list and the top bar, e.g. "Ahmed (front desk)". */
  name: text("name"),
  /** Switched off by the owner (e.g. the employee left): can't log in. Never deleted. */
  active: boolean("active").notNull().default(true),
  lastLoginAt: ts("last_login_at"),
  createdAt: createdAt(),
}, (t) => [
  // Exactly one owner per gym (employees are unlimited).
  uniqueIndex("admin_users_one_owner_uq").on(t.businessId).where(sql`${t.role} = 'owner'`),
  index("admin_users_business_idx").on(t.businessId),
]);

export const adminSessions = pgTable(
  "admin_sessions",
  {
    id: id(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    /** SHA-256 of the cookie value. If the DB leaks, the cookies still can't be used. */
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("admin_sessions_user_idx").on(t.adminUserId)],
);

// ---------------------------------------------------------------------------
// resources: who gets booked – doctors, stylists, trainers
// ---------------------------------------------------------------------------
export const resources = pgTable(
  "resources",
  {
    id: id(),
    businessId: businessId(),
    name: text("name").notNull(), // "Dr. Ayesha Khan"
    title: text("title"), // "Dentist", "Senior Stylist", "Trainer"
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("resources_business_idx").on(t.businessId)],
);

// ---------------------------------------------------------------------------
// services: the kinds of personal training session that can be booked,
// e.g. "Personal Training 60 min" (one member with one trainer at a time).
// ---------------------------------------------------------------------------
export const services = pgTable(
  "services",
  {
    id: id(),
    businessId: businessId(),
    name: text("name").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    /** Shown only for information; there are no online payments in the MVP. */
    pricePkr: integer("price_pkr"),
    /** false = staff book it (phone/walk-in only). Hidden on the public page. */
    bookableOnline: boolean("bookable_online").notNull().default(true),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("services_business_idx").on(t.businessId),
    check("services_duration_positive", sql`${t.durationMinutes} > 0`),
  ],
);

/** Which resource can do which service (Sana does haircuts but not facials). */
export const resourceServices = pgTable(
  "resource_services",
  {
    businessId: businessId(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.resourceId, t.serviceId] })],
);

// ---------------------------------------------------------------------------
// working_hours: weekly schedule per resource, in LOCAL wall-clock time
// e.g. Dr. Khan, Monday (1), 600 -> 840  means Mon 10:00–14:00 PKT.
// Several rows on one day = split shift (e.g. a lunch break).
// ---------------------------------------------------------------------------
export const workingHours = pgTable(
  "working_hours",
  {
    id: id(),
    businessId: businessId(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    weekday: smallint("weekday").notNull(), // 0 = Sunday ... 6 = Saturday
    startMinute: smallint("start_minute").notNull(), // minutes after local midnight
    endMinute: smallint("end_minute").notNull(),
  },
  (t) => [
    index("working_hours_resource_idx").on(t.resourceId, t.weekday),
    check("working_hours_weekday", sql`${t.weekday} BETWEEN 0 AND 6`),
    check(
      "working_hours_range",
      sql`${t.startMinute} >= 0 AND ${t.endMinute} <= 1440 AND ${t.startMinute} < ${t.endMinute}`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// time_off: one-off blocks (leave, Eid holiday). resource_id NULL = whole business closed.
// ---------------------------------------------------------------------------
export const timeOff = pgTable(
  "time_off",
  {
    id: id(),
    businessId: businessId(),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "cascade" }),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("time_off_business_idx").on(t.businessId, t.startsAt),
    check("time_off_range", sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

// ---------------------------------------------------------------------------
// customers: identified by phone number (no account needed)
// ---------------------------------------------------------------------------
export const customers = pgTable(
  "customers",
  {
    id: id(),
    businessId: businessId(),
    name: text("name").notNull(),
    /** Always "+923XXXXXXXXX" (see src/lib/phone.ts). NULL once data is deleted. */
    phone: text("phone"),
    /** Set when the customer says STOP. We never message them again. */
    optedOutAt: ts("opted_out_at"),
    /** Set when the owner deletes this customer's data. Name/phone are wiped,
     *  but the anonymous booking rows stay so the reports remain correct. */
    deletedAt: ts("deleted_at"),
    /**
     * A standing membership discount for someone the owner knows, applied at
     * every renewal: kind "percent" (value 1–100) or "amount" (value in Rs).
     */
    discountKind: text("discount_kind"),
    discountValue: integer("discount_value"),
    discountReason: text("discount_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "customers_discount",
      sql`(${t.discountKind} IS NULL AND ${t.discountValue} IS NULL)
        OR (${t.discountKind} = 'percent' AND ${t.discountValue} BETWEEN 1 AND 100)
        OR (${t.discountKind} = 'amount' AND ${t.discountValue} BETWEEN 1 AND 10000000)`,
    ),
    // One customer per phone number per business.
    uniqueIndex("customers_business_phone_uq")
      .on(t.businessId, t.phone)
      .where(sql`${t.phone} IS NOT NULL`),
  ],
);

// ---------------------------------------------------------------------------
// bookings: one customer visit. A booking may hold several back-to-back services as ONE booking
// with 2 booking_items. The customer's history = all their bookings.
// ---------------------------------------------------------------------------
export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    businessId: businessId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    status: bookingStatus("status").notNull().default("booked"),
    source: bookingSource("source").notNull(),
    /** Start of the first item / end of the last item (copied here for fast lists). */
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    /** Set when working hours / time off changed after booking, e.g.
     *  "Dr. Khan is now on leave at this time". Staff see a warning. */
    needsAttention: text("needs_attention"),
    /** If this booking took a slot that someone else had cancelled, which
     *  booking was that? Powers the "slots recovered" report. */
    recoveredFromBookingId: uuid("recovered_from_booking_id"),
    confirmedAt: ts("confirmed_at"),
    cancelledAt: ts("cancelled_at"),
    cancelledBy: text("cancelled_by"), // "customer" | "staff"
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("bookings_business_start_idx").on(t.businessId, t.startsAt),
    index("bookings_customer_idx").on(t.customerId),
    check("bookings_range", sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

// ---------------------------------------------------------------------------
// booking_items: the actual blocks of time inside a booking.
// - Appointment item: resource + start/end. `blocks_time` is true while the
//   booking is active; a database rule (see 0001_constraints.sql) makes it
//   IMPOSSIBLE for two blocking items of the same resource to overlap.
//   That rule is our protection against double booking.
// ---------------------------------------------------------------------------
export const bookingItems = pgTable(
  "booking_items",
  {
    id: id(),
    businessId: businessId(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    /** true = this item occupies the resource's time (appointments of active bookings). */
    blocksTime: boolean("blocks_time").notNull().default(true),
    /** false once the booking is cancelled (frees the time slot). */
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    index("booking_items_booking_idx").on(t.bookingId),
    index("booking_items_resource_idx").on(t.resourceId, t.startsAt),
    check("booking_items_range", sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

// ---------------------------------------------------------------------------
// reminder_rules: "send a reminder X minutes before". Default 1440 (24h) and 120 (2h).
// ---------------------------------------------------------------------------
export const reminderRules = pgTable(
  "reminder_rules",
  {
    id: id(),
    businessId: businessId(),
    minutesBefore: integer("minutes_before").notNull(),
    /** Which message_templates.key to use, e.g. "reminder_day_before". */
    templateKey: text("template_key").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    uniqueIndex("reminder_rules_business_minutes_uq").on(t.businessId, t.minutesBefore),
    check("reminder_rules_positive", sql`${t.minutesBefore} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// message_templates: editable message text per business (English).
// Variables: {customer_name} {service} {staff} {date} {time} {business_name} {link}
// ---------------------------------------------------------------------------
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: id(),
    businessId: businessId(),
    key: text("key").notNull(), // "booking_received", "reminder_day_before", ...
    body: text("body").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("message_templates_business_key_uq").on(t.businessId, t.key)],
);

// ---------------------------------------------------------------------------
// scheduled_messages: every message we INTEND to send, created when the
// booking is made. The reminder job picks up due rows.
//
// `dedupe_key` + the unique index make duplicates impossible: the same
// reminder for the same appointment time can only ever exist once, however
// many times the job runs. Example key: "reminder:<rule id>:2026-11-29T10:30:00.000Z".
// If a booking is rescheduled, the new time gives a new key (a new reminder).
// ---------------------------------------------------------------------------
export const scheduledMessages = pgTable(
  "scheduled_messages",
  {
    id: id(),
    businessId: businessId(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    kind: messageKind("kind").notNull(),
    reminderRuleId: uuid("reminder_rule_id").references(() => reminderRules.id, {
      onDelete: "set null",
    }),
    templateKey: text("template_key").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    sendAt: ts("send_at").notNull(),
    status: scheduledMessageStatus("status").notNull().default("pending"),
    /** When the job started sending (used to spot crashed sends). */
    claimedAt: ts("claimed_at"),
    sentAt: ts("sent_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("scheduled_messages_dedupe_uq").on(t.bookingId, t.dedupeKey),
    index("scheduled_messages_due_idx").on(t.status, t.sendAt),
  ],
);

// ---------------------------------------------------------------------------
// message_log: every message actually sent (or attempted): who, what, when, status.
// ---------------------------------------------------------------------------
export const messageLog = pgTable(
  "message_log",
  {
    id: id(),
    businessId: businessId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    scheduledMessageId: uuid("scheduled_message_id").references(() => scheduledMessages.id, {
      onDelete: "set null",
    }),
    channel: messageChannel("channel").notNull(),
    toPhone: text("to_phone"),
    body: text("body"),
    status: messageLogStatus("status").notNull(),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("message_log_business_idx").on(t.businessId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// action_tokens: the secret code inside each customer link (/b/<token>).
// We store only a SHA-256 hash, so even someone who reads the database can't
// build a working link. One token belongs to ONE booking, and only allows
// confirm / cancel / reschedule / stop-messages for that booking.
// ---------------------------------------------------------------------------
export const actionTokens = pgTable(
  "action_tokens",
  {
    id: id(),
    businessId: businessId(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("action_tokens_booking_idx").on(t.bookingId)],
);

// ---------------------------------------------------------------------------
// rate_limits: counts requests per key per time window, to stop spam bookings.
// (Not tied to one business: keys look like "book:ip:1.2.3.4".)
// We use the database because serverless servers don't share memory.
// ---------------------------------------------------------------------------
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

// ===========================================================================
// GYM MEMBERSHIPS
// ===========================================================================

/**
 * membership_plans: what the gym sells, e.g. "Monthly – Rs 5,000" (1 month)
 * or "Yearly – Rs 50,000" (12 months). Deactivated, never deleted.
 */
export const membershipPlans = pgTable(
  "membership_plans",
  {
    id: id(),
    businessId: businessId(),
    name: text("name").notNull(),
    durationMonths: integer("duration_months").notNull(),
    pricePkr: integer("price_pkr").notNull(),
    /** How many people one sale covers: 1 normally, 2 for a couple plan, etc. */
    people: integer("people").notNull().default(1),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("membership_plans_business_idx").on(t.businessId),
    check("membership_plans_people", sql`${t.people} BETWEEN 1 AND 10`),
    check("membership_plans_duration", sql`${t.durationMonths} BETWEEN 1 AND 24`),
    check("membership_plans_price", sql`${t.pricePkr} >= 0`),
  ],
);

export const membershipStatus = pgEnum("membership_status", ["active", "cancelled"]);

/**
 * memberships: one paid-for period for one member, e.g. 1 Dec – 31 Dec.
 * Dates are LOCAL calendar dates (Pakistan), inclusive: the member may come
 * in on every day from starts_on to ends_on.
 * "Expired" isn't stored – it simply means ends_on is before today, so it can
 * never be out of date. Renewing adds a new row that starts the day after.
 * The price is worked out at the moment of sale and saved, so changing a plan's
 * price, a discount or the tax rate later never changes what was sold:
 *   price_pkr (what's owed) = list_price_pkr − discount_pkr + tax_pkr
 * Plans for several people (e.g. a couple plan): every person gets their own
 * row with the same group_id. The person who pays holds the whole price; the
 * others have price 0, so money is never counted twice.
 */
export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    businessId: businessId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => membershipPlans.id),
    planName: text("plan_name").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    /** What's owed in total: list price − discount + tax. */
    pricePkr: integer("price_pkr").notNull(),
    /** The plan's price at the time of sale. */
    listPricePkr: integer("list_price_pkr").notNull(),
    discountPkr: integer("discount_pkr").notNull().default(0),
    /** Why there's a discount, e.g. "20% off – friend of owner". */
    discountNote: text("discount_note"),
    /** The tax rate used (basis points, 1600 = 16%) and the tax amount. */
    taxRateBp: integer("tax_rate_bp").notNull().default(0),
    taxPkr: integer("tax_pkr").notNull().default(0),
    /** Same value on every membership sold together on a multi-person plan. */
    groupId: uuid("group_id"),
    status: membershipStatus("status").notNull().default("active"),
    cancelledAt: ts("cancelled_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("memberships_customer_idx").on(t.customerId, t.endsOn),
    index("memberships_business_ends_idx").on(t.businessId, t.endsOn),
    index("memberships_group_idx").on(t.groupId),
    check("memberships_dates", sql`${t.startsOn} <= ${t.endsOn}`),
    check("memberships_price_math", sql`${t.pricePkr} = ${t.listPricePkr} - ${t.discountPkr} + ${t.taxPkr}`),
    check("memberships_amounts", sql`${t.discountPkr} >= 0 AND ${t.taxPkr} >= 0 AND ${t.discountPkr} <= ${t.listPricePkr}`),
  ],
);

// ===========================================================================
// PAYMENTS (recorded by staff – no online payment)
// ===========================================================================

export const paymentMethod = pgEnum("payment_method", ["cash", "bank", "jazzcash", "easypaisa", "other"]);

/**
 * payments: money a member paid, written down by staff.
 * - membership_id links the payment to the period it pays for (a payment can
 *   renew a membership in the same step). NULL = a payment for something else.
 * - receipt_no counts up per gym: 1, 2, 3… shown on the receipt.
 * - paid_on is the LOCAL date the money was received.
 * - Mistakes are VOIDED (voided_at set), never deleted, so receipt numbers
 *   never have gaps and the history stays honest.
 */
export const payments = pgTable(
  "payments",
  {
    id: id(),
    businessId: businessId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").references(() => memberships.id, { onDelete: "set null" }),
    receiptNo: integer("receipt_no").notNull(),
    amountPkr: integer("amount_pkr").notNull(),
    method: paymentMethod("method").notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    note: text("note"),
    voidedAt: ts("voided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payments_business_receipt_uq").on(t.businessId, t.receiptNo),
    index("payments_customer_idx").on(t.customerId, t.paidOn),
    index("payments_membership_idx").on(t.membershipId),
    index("payments_business_paid_idx").on(t.businessId, t.paidOn),
    check("payments_amount", sql`${t.amountPkr} > 0`),
  ],
);

// ===========================================================================
// CHECK-INS (staff tap "Check in" when a member arrives)
// ===========================================================================

/**
 * check_ins: one row per member per day they came in.
 * - checkin_date is the LOCAL (Pakistan) date, so "today" is easy and a
 *   second tap on the same day doesn't count twice.
 * - member_state / fee_state are a snapshot of their status at that moment
 *   (e.g. "came in while expired"), used by reports.
 */
export const checkIns = pgTable(
  "check_ins",
  {
    id: id(),
    businessId: businessId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    checkinDate: date("checkin_date", { mode: "string" }).notNull(),
    checkedInAt: ts("checked_in_at").notNull().defaultNow(),
    memberState: text("member_state").notNull(),
    feeState: text("fee_state").notNull(),
  },
  (t) => [
    uniqueIndex("check_ins_customer_day_uq").on(t.customerId, t.checkinDate),
    index("check_ins_business_day_idx").on(t.businessId, t.checkinDate),
    check("check_ins_member_state", sql`${t.memberState} IN ('active', 'ending_soon', 'expired', 'none')`),
    check("check_ins_fee_state", sql`${t.feeState} IN ('paid', 'due', 'overdue')`),
  ],
);
