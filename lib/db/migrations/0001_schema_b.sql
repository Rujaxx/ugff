CREATE TABLE "dues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount_due_paise" integer NOT NULL,
	"due_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dues_period_check" CHECK ("dues"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "dues_amount_check" CHECK ("dues"."amount_due_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"due_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	CONSTRAINT "payment_allocations_amount_check" CHECK ("payment_allocations"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"status" text DEFAULT 'pending_verification' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"verified_via" text,
	"member_response" text DEFAULT 'none' NOT NULL,
	"dispute_note" text,
	"receipt_no" text,
	"reverses_payment_id" uuid,
	"batch_id" uuid,
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount_paise" > 0),
	CONSTRAINT "payments_method_check" CHECK ("payments"."method" in ('cash', 'upi', 'bank')),
	CONSTRAINT "payments_status_check" CHECK ("payments"."status" in ('pending_verification', 'verified', 'rejected', 'reversed')),
	CONSTRAINT "payments_member_response_check" CHECK ("payments"."member_response" in ('none', 'confirmed', 'disputed')),
	CONSTRAINT "payments_verified_via_check" CHECK ("payments"."verified_via" is null or "payments"."verified_via" in ('member', 'staff', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "receipt_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "receipt_counters_last_check" CHECK ("receipt_counters"."last" >= 0)
);
--> statement-breakpoint
ALTER TABLE "dues" ADD CONSTRAINT "dues_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_due_id_dues_id_fk" FOREIGN KEY ("due_id") REFERENCES "public"."dues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_members_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_members_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dues_member_period_key" ON "dues" USING btree ("member_id","period");--> statement-breakpoint
CREATE INDEX "dues_period_idx" ON "dues" USING btree ("period");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_payment_due_key" ON "payment_allocations" USING btree ("payment_id","due_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_due_idx" ON "payment_allocations" USING btree ("due_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_receipt_no_key" ON "payments" USING btree ("receipt_no") WHERE "payments"."receipt_no" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_method_reference_key" ON "payments" USING btree ("method","reference") WHERE "payments"."reference" is not null;--> statement-breakpoint
CREATE INDEX "payments_member_status_idx" ON "payments" USING btree ("member_id","status");--> statement-breakpoint
CREATE INDEX "payments_pending_idx" ON "payments" USING btree ("status") WHERE "payments"."status" = 'pending_verification';--> statement-breakpoint
CREATE INDEX "payments_recorded_by_idx" ON "payments" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX "payments_verified_by_idx" ON "payments" USING btree ("verified_by");--> statement-breakpoint
CREATE INDEX "payments_reverses_idx" ON "payments" USING btree ("reverses_payment_id");--> statement-breakpoint
CREATE INDEX "payments_batch_idx" ON "payments" USING btree ("batch_id") WHERE "payments"."batch_id" is not null;