CREATE TABLE "loan_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_id" uuid NOT NULL,
	"approved_paise" integer NOT NULL,
	"percent" integer NOT NULL,
	"amount_paise" integer NOT NULL,
	"cash_entry_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_fees_amount_check" CHECK ("loan_fees"."amount_paise" >= 0 and "loan_fees"."amount_paise" <= "loan_fees"."approved_paise")
);
--> statement-breakpoint
ALTER TABLE "cash_entries" DROP CONSTRAINT "cash_entries_category_check";--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "file_charge_paise" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "loan_fees" ADD CONSTRAINT "loan_fees_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "loan_fees_loan_key" ON "loan_fees" USING btree ("loan_id") WHERE "loan_fees"."reversed_at" is null;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_category_check" CHECK ("cash_entries"."category" in ('opening', 'contribution', 'loan_out', 'loan_back', 'expense', 'adjustment', 'income', 'transfer', 'file_charge'));--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_file_charge_check" CHECK ("loans"."file_charge_paise" >= 0 and ("loans"."approved_paise" is null or "loans"."file_charge_paise" <= "loans"."approved_paise"));