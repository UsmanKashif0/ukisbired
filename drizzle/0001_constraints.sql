-- ===========================================================================
-- Hand-written rules that Drizzle can't generate.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. NO DOUBLE BOOKING – enforced by the database itself.
--
-- "btree_gist" is a standard Postgres extension (enabled on Supabase too) that
-- lets an EXCLUDE constraint compare normal columns (resource_id) together
-- with time ranges.
--
-- The rule reads: "no two rows may have the SAME resource_id AND OVERLAPPING
-- time ranges, among rows where blocks_time is true".
-- '[)' means the range includes its start but not its end, so a 10:00-10:30
-- booking and a 10:30-11:00 booking are allowed back-to-back.
--
-- Even if two customers press "Book" at the exact same millisecond, Postgres
-- accepts one and rejects the other with error code 23P01, which the app
-- turns into "Sorry, that slot was just taken".
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "booking_items"
  ADD CONSTRAINT "booking_items_no_overlap"
  EXCLUDE USING gist (
    "resource_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("blocks_time");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. "Slots recovered" link: points at the cancelled booking whose slot was
--    reused. If that old booking is deleted, just clear the link.
-- ---------------------------------------------------------------------------
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_recovered_from_fk"
  FOREIGN KEY ("recovered_from_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. Row-level security (RLS) ON for every table, with NO policies.
--
-- Why: Supabase automatically offers a public REST API for tables in the
-- "public" schema. With RLS on and no policies, that API can read nothing.
-- Our app connects as the database owner, which is not affected by RLS,
-- so the app itself works normally. On plain Postgres this is harmless.
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'businesses','admin_users','admin_sessions','resources','services',
    'resource_services','working_hours','time_off','class_sessions','customers',
    'bookings','booking_items','reminder_rules','message_templates',
    'scheduled_messages','message_log','action_tokens','rate_limits'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
