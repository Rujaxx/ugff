CREATE TABLE "corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corrections_target_type_check" CHECK ("corrections"."target_type" in ('payment', 'loan_repayment', 'expense', 'cash_entry')),
	CONSTRAINT "corrections_status_check" CHECK ("corrections"."status" in ('requested', 'approved', 'rejected')),
	CONSTRAINT "corrections_reason_check" CHECK (length(btrim("corrections"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submitted_by" uuid NOT NULL,
	"category" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"purpose" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"paid_by" uuid,
	"paid_on" date,
	"method" text,
	"reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_amount_check" CHECK ("expenses"."amount_paise" > 0),
	CONSTRAINT "expenses_status_check" CHECK ("expenses"."status" in ('requested', 'approved', 'rejected', 'paid', 'cancelled')),
	CONSTRAINT "expenses_method_check" CHECK ("expenses"."method" is null or "expenses"."method" in ('cash', 'upi', 'bank'))
);
--> statement-breakpoint
CREATE TABLE "loan_installments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"due_date" date NOT NULL,
	"amount_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_installments_seq_check" CHECK ("loan_installments"."seq" > 0),
	CONSTRAINT "loan_installments_amount_check" CHECK ("loan_installments"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "loan_repayments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_id" uuid NOT NULL,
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
	"reverses_repayment_id" uuid,
	"batch_id" uuid,
	CONSTRAINT "loan_repayments_amount_check" CHECK ("loan_repayments"."amount_paise" > 0),
	CONSTRAINT "loan_repayments_method_check" CHECK ("loan_repayments"."method" in ('cash', 'upi', 'bank')),
	CONSTRAINT "loan_repayments_status_check" CHECK ("loan_repayments"."status" in ('pending_verification', 'verified', 'rejected', 'reversed')),
	CONSTRAINT "loan_repayments_member_response_check" CHECK ("loan_repayments"."member_response" in ('none', 'confirmed', 'disputed')),
	CONSTRAINT "loan_repayments_verified_via_check" CHECK ("loan_repayments"."verified_via" is null or "loan_repayments"."verified_via" in ('member', 'staff', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"requested_paise" integer NOT NULL,
	"purpose" text NOT NULL,
	"installments_requested" integer NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"approved_paise" integer,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"disbursed_on" date,
	"disbursed_by" uuid,
	"disbursement_method" text,
	"disbursement_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loans_requested_check" CHECK ("loans"."requested_paise" > 0),
	CONSTRAINT "loans_approved_check" CHECK ("loans"."approved_paise" is null or "loans"."approved_paise" > 0),
	CONSTRAINT "loans_installments_check" CHECK ("loans"."installments_requested" > 0),
	CONSTRAINT "loans_status_check" CHECK ("loans"."status" in ('requested', 'approved', 'rejected', 'disbursed', 'closed', 'cancelled')),
	CONSTRAINT "loans_disbursement_method_check" CHECK ("loans"."disbursement_method" is null or "loans"."disbursement_method" in ('cash', 'upi', 'bank'))
);
--> statement-breakpoint
ALTER TABLE "corrections" ADD CONSTRAINT "corrections_requested_by_members_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corrections" ADD CONSTRAINT "corrections_decided_by_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_submitted_by_members_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_decided_by_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_by_members_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_installments" ADD CONSTRAINT "loan_installments_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayments" ADD CONSTRAINT "loan_repayments_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayments" ADD CONSTRAINT "loan_repayments_recorded_by_members_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayments" ADD CONSTRAINT "loan_repayments_verified_by_members_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_decided_by_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_disbursed_by_members_id_fk" FOREIGN KEY ("disbursed_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "corrections_target_idx" ON "corrections" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "corrections_status_idx" ON "corrections" USING btree ("status");--> statement-breakpoint
CREATE INDEX "corrections_requested_by_idx" ON "corrections" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "corrections_decided_by_idx" ON "corrections" USING btree ("decided_by");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_method_reference_key" ON "expenses" USING btree ("method","reference") WHERE "expenses"."reference" is not null;--> statement-breakpoint
CREATE INDEX "expenses_status_idx" ON "expenses" USING btree ("status");--> statement-breakpoint
CREATE INDEX "expenses_submitted_by_idx" ON "expenses" USING btree ("submitted_by");--> statement-breakpoint
CREATE INDEX "expenses_decided_by_idx" ON "expenses" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "expenses_paid_by_idx" ON "expenses" USING btree ("paid_by");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_installments_loan_seq_key" ON "loan_installments" USING btree ("loan_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_repayments_receipt_no_key" ON "loan_repayments" USING btree ("receipt_no") WHERE "loan_repayments"."receipt_no" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "loan_repayments_method_reference_key" ON "loan_repayments" USING btree ("method","reference") WHERE "loan_repayments"."reference" is not null;--> statement-breakpoint
CREATE INDEX "loan_repayments_loan_status_idx" ON "loan_repayments" USING btree ("loan_id","status");--> statement-breakpoint
CREATE INDEX "loan_repayments_pending_idx" ON "loan_repayments" USING btree ("status") WHERE "loan_repayments"."status" = 'pending_verification';--> statement-breakpoint
CREATE INDEX "loan_repayments_recorded_by_idx" ON "loan_repayments" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX "loan_repayments_verified_by_idx" ON "loan_repayments" USING btree ("verified_by");--> statement-breakpoint
CREATE INDEX "loan_repayments_reverses_idx" ON "loan_repayments" USING btree ("reverses_repayment_id");--> statement-breakpoint
CREATE INDEX "loan_repayments_batch_idx" ON "loan_repayments" USING btree ("batch_id") WHERE "loan_repayments"."batch_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "loans_one_active_per_member" ON "loans" USING btree ("member_id") WHERE "loans"."status" in ('requested', 'approved', 'disbursed');--> statement-breakpoint
CREATE INDEX "loans_status_idx" ON "loans" USING btree ("status");--> statement-breakpoint
CREATE INDEX "loans_decided_by_idx" ON "loans" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "loans_disbursed_by_idx" ON "loans" USING btree ("disbursed_by");