-- Group classes are removed: bookings are now personal training only.
-- 1. Remove class bookings (their items point at class sessions). Messages and
--    links for them go too (cascade); sent-message history is kept (set null).
DELETE FROM "bookings" WHERE "id" IN (
  SELECT "booking_id" FROM "booking_items" WHERE "class_session_id" IS NOT NULL
);--> statement-breakpoint
-- 2. Remove class services (their timetable and staff links cascade).
DELETE FROM "services" WHERE "kind" = 'class';--> statement-breakpoint
-- 3. Drop the class columns, table and type.
ALTER TABLE "booking_items" DROP CONSTRAINT "booking_items_class_no_block";--> statement-breakpoint
ALTER TABLE "booking_items" DROP CONSTRAINT "booking_items_class_session_id_class_sessions_id_fk";--> statement-breakpoint
DROP INDEX "booking_items_class_idx";--> statement-breakpoint
ALTER TABLE "booking_items" DROP COLUMN "class_session_id";--> statement-breakpoint
DROP TABLE "class_sessions";--> statement-breakpoint
ALTER TABLE "services" DROP CONSTRAINT "services_class_capacity";--> statement-breakpoint
ALTER TABLE "services" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "services" DROP COLUMN "default_capacity";--> statement-breakpoint
DROP TYPE "public"."service_kind";--> statement-breakpoint
-- 4. Every gym also gets a "3 Months" starter plan (price is editable), placed
--    between Monthly and Yearly.
UPDATE "membership_plans" SET "sort_order" = 2 WHERE "name" = 'Yearly' AND "duration_months" = 12 AND "sort_order" = 1;--> statement-breakpoint
INSERT INTO "membership_plans" ("business_id", "name", "duration_months", "price_pkr", "sort_order")
SELECT b."id", '3 Months', 3, 14000, 1 FROM "businesses" b
WHERE NOT EXISTS (SELECT 1 FROM "membership_plans" p WHERE p."business_id" = b."id" AND p."duration_months" = 3);
