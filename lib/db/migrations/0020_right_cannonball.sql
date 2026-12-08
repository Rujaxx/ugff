CREATE TABLE "fine_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fine_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"receipt_no" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"cash_entry_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fine_payments_method_check" CHECK ("fine_payments"."method" in ('cash', 'upi', 'bank')),
	CONSTRAINT "fine_payments_amount_check" CHECK ("fine_payments"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "fines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'unpaid' NOT NULL,
	"created_by" uuid NOT NULL,
	"waived_by" uuid,
	"waived_reason" text,
	"waived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fines_status_check" CHECK ("fines"."status" in ('unpaid', 'paid', 'waived')),
	CONSTRAINT "fines_amount_check" CHECK ("fines"."amount_paise" > 0),
	CONSTRAINT "fines_waived_check" CHECK (("fines"."status" = 'waived') = ("fines"."waived_at" is not null and "fines"."waived_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "cash_entries" DROP CONSTRAINT "cash_entries_category_check";--> statement-breakpoint
ALTER TABLE "corrections" DROP CONSTRAINT "corrections_target_type_check";--> statement-breakpoint
ALTER TABLE "fine_payments" ADD CONSTRAINT "fine_payments_fine_id_fines_id_fk" FOREIGN KEY ("fine_id") REFERENCES "public"."fines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fine_payments" ADD CONSTRAINT "fine_payments_recorded_by_members_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fines" ADD CONSTRAINT "fines_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fines" ADD CONSTRAINT "fines_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fines" ADD CONSTRAINT "fines_waived_by_members_id_fk" FOREIGN KEY ("waived_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fine_payments_recorded_by_idx" ON "fine_payments" USING btree ("recorded_by");--> statement-breakpoint
CREATE UNIQUE INDEX "fine_payments_one_live_key" ON "fine_payments" USING btree ("fine_id") WHERE "fine_payments"."reversed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "fine_payments_receipt_key" ON "fine_payments" USING btree ("receipt_no");--> statement-breakpoint
CREATE INDEX "fines_member_status_idx" ON "fines" USING btree ("member_id","status");--> statement-breakpoint
CREATE INDEX "fines_created_by_idx" ON "fines" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "fines_waived_by_idx" ON "fines" USING btree ("waived_by");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_category_check" CHECK ("cash_entries"."category" in ('opening', 'contribution', 'loan_out', 'loan_back', 'expense', 'adjustment', 'income', 'transfer', 'file_charge', 'investment', 'investment_return', 'fine'));--> statement-breakpoint
ALTER TABLE "corrections" ADD CONSTRAINT "corrections_target_type_check" CHECK ("corrections"."target_type" in ('payment', 'loan_repayment', 'expense', 'cash_entry', 'fine_payment'));