CREATE TABLE "installment_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"seq" integer,
	"from_date" date,
	"to_date" date,
	"reason" text NOT NULL,
	"before" jsonb NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "installment_changes_kind_check" CHECK ("installment_changes"."kind" in ('reschedule', 'skip', 'restructure'))
);
--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "installments_approved" integer;--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "first_due_on" date;--> statement-breakpoint
ALTER TABLE "installment_changes" ADD CONSTRAINT "installment_changes_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_changes" ADD CONSTRAINT "installment_changes_changed_by_members_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "installment_changes_loan_idx" ON "installment_changes" USING btree ("loan_id","created_at");--> statement-breakpoint
CREATE INDEX "installment_changes_changed_by_idx" ON "installment_changes" USING btree ("changed_by");--> statement-breakpoint
-- The schedule is now made at payout. Loans already approved keep their count; their old schedule goes.
UPDATE "loans" SET "installments_approved" = (SELECT count(*) FROM "loan_installments" li WHERE li."loan_id" = "loans"."id")
  WHERE "status" IN ('approved', 'disbursed', 'closed');--> statement-breakpoint
UPDATE "loans" SET "installments_approved" = "installments_requested" WHERE "installments_approved" = 0;--> statement-breakpoint
DELETE FROM "loan_installments" WHERE "loan_id" IN (SELECT "id" FROM "loans" WHERE "status" = 'approved');--> statement-breakpoint
-- A schedule change is history: insert-only.
CREATE TRIGGER installment_changes_insert_only
  BEFORE UPDATE OR DELETE ON installment_changes
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
