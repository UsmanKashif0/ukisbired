ALTER TABLE "businesses" ADD COLUMN "tax_rate_bp" integer DEFAULT 1600 NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "discount_kind" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "discount_value" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "discount_reason" text;--> statement-breakpoint
ALTER TABLE "membership_plans" ADD COLUMN "people" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Existing memberships were sold before discounts and tax: their list price is what they cost.
ALTER TABLE "memberships" ADD COLUMN "list_price_pkr" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "memberships" SET "list_price_pkr" = "price_pkr";--> statement-breakpoint
ALTER TABLE "memberships" ALTER COLUMN "list_price_pkr" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "discount_pkr" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "discount_note" text;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "tax_rate_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "tax_pkr" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE INDEX "memberships_group_idx" ON "memberships" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_tax_rate" CHECK ("businesses"."tax_rate_bp" BETWEEN 0 AND 10000);--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_discount" CHECK (("customers"."discount_kind" IS NULL AND "customers"."discount_value" IS NULL)
        OR ("customers"."discount_kind" = 'percent' AND "customers"."discount_value" BETWEEN 1 AND 100)
        OR ("customers"."discount_kind" = 'amount' AND "customers"."discount_value" BETWEEN 1 AND 10000000));--> statement-breakpoint
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_people" CHECK ("membership_plans"."people" BETWEEN 1 AND 10);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_price_math" CHECK ("memberships"."price_pkr" = "memberships"."list_price_pkr" - "memberships"."discount_pkr" + "memberships"."tax_pkr");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_amounts" CHECK ("memberships"."discount_pkr" >= 0 AND "memberships"."tax_pkr" >= 0 AND "memberships"."discount_pkr" <= "memberships"."list_price_pkr");