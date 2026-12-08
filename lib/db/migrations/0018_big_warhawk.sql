CREATE TABLE "investment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"investment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" integer,
	"note" text,
	"cash_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investment_events_kind_check" CHECK ("investment_events"."kind" in ('value', 'return', 'close')),
	CONSTRAINT "investment_events_amount_check" CHECK (("investment_events"."kind" = 'close' and "investment_events"."amount_paise" is null) or ("investment_events"."kind" <> 'close' and "investment_events"."amount_paise" >= 0))
);
--> statement-breakpoint
CREATE TABLE "investments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"account" text NOT NULL,
	"invested_on" date NOT NULL,
	"matures_on" date,
	"status" text DEFAULT 'open' NOT NULL,
	"value_paise" integer,
	"cash_entry_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investments_status_check" CHECK ("investments"."status" in ('open', 'closed')),
	CONSTRAINT "investments_amount_check" CHECK ("investments"."amount_paise" > 0),
	CONSTRAINT "investments_account_check" CHECK ("investments"."account" in ('cash', 'bank'))
);
--> statement-breakpoint
ALTER TABLE "cash_entries" DROP CONSTRAINT "cash_entries_category_check";--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_investment_id_investments_id_fk" FOREIGN KEY ("investment_id") REFERENCES "public"."investments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_events" ADD CONSTRAINT "investment_events_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investments" ADD CONSTRAINT "investments_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investments" ADD CONSTRAINT "investments_closed_by_members_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investment_events_investment_idx" ON "investment_events" USING btree ("investment_id","created_at");--> statement-breakpoint
CREATE INDEX "investment_events_created_by_idx" ON "investment_events" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "investments_status_idx" ON "investments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "investments_created_by_idx" ON "investments" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "investments_closed_by_idx" ON "investments" USING btree ("closed_by");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_category_check" CHECK ("cash_entries"."category" in ('opening', 'contribution', 'loan_out', 'loan_back', 'expense', 'adjustment', 'income', 'transfer', 'file_charge', 'investment', 'investment_return'));--> statement-breakpoint
-- What happened to an investment is history: insert-only, like the cash book.
CREATE TRIGGER investment_events_insert_only
  BEFORE UPDATE OR DELETE ON investment_events
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
