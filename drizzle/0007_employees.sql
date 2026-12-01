CREATE TYPE "public"."user_role" AS ENUM('owner', 'staff');--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "role" "user_role" DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "last_login_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_users_one_owner_uq" ON "admin_users" USING btree ("business_id") WHERE "admin_users"."role" = 'owner';--> statement-breakpoint
CREATE INDEX "admin_users_business_idx" ON "admin_users" USING btree ("business_id");