CREATE TABLE "member_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"reason" text NOT NULL,
	"account" text NOT NULL,
	"created_by" uuid NOT NULL,
	"cash_entry_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_adjustments_direction_check" CHECK ("member_adjustments"."direction" in ('credit', 'debit')),
	CONSTRAINT "member_adjustments_amount_check" CHECK ("member_adjustments"."amount_paise" > 0),
	CONSTRAINT "member_adjustments_account_check" CHECK ("member_adjustments"."account" in ('cash', 'bank'))
);
--> statement-breakpoint
DROP INDEX "payments_method_reference_key";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "replaces_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "member_adjustments" ADD CONSTRAINT "member_adjustments_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_adjustments" ADD CONSTRAINT "member_adjustments_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_adjustments_member_idx" ON "member_adjustments" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "member_adjustments_created_by_idx" ON "member_adjustments" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "payments_replaces_idx" ON "payments" USING btree ("replaces_payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_method_reference_key" ON "payments" USING btree ("method","reference") WHERE "payments"."reference" is not null and "payments"."status" <> 'reversed';--> statement-breakpoint
-- Adjustments are insert-only, like the cash book they post to.
CREATE TRIGGER member_adjustments_insert_only
  BEFORE UPDATE OR DELETE ON member_adjustments
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
