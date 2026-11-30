CREATE TABLE "check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"checkin_date" date NOT NULL,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"member_state" text NOT NULL,
	"fee_state" text NOT NULL,
	CONSTRAINT "check_ins_member_state" CHECK ("check_ins"."member_state" IN ('active', 'ending_soon', 'expired', 'none')),
	CONSTRAINT "check_ins_fee_state" CHECK ("check_ins"."fee_state" IN ('paid', 'due', 'overdue'))
);
--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_customer_day_uq" ON "check_ins" USING btree ("customer_id","checkin_date");--> statement-breakpoint
CREATE INDEX "check_ins_business_day_idx" ON "check_ins" USING btree ("business_id","checkin_date");--> statement-breakpoint
-- Same protection as every other table: Supabase's public API can read nothing.
ALTER TABLE "check_ins" ENABLE ROW LEVEL SECURITY;
