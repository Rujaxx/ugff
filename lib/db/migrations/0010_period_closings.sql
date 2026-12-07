CREATE TABLE "period_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"opening_cash_paise" integer DEFAULT 0 NOT NULL,
	"opening_bank_paise" integer DEFAULT 0 NOT NULL,
	"in_cash_paise" integer DEFAULT 0 NOT NULL,
	"in_bank_paise" integer DEFAULT 0 NOT NULL,
	"out_cash_paise" integer DEFAULT 0 NOT NULL,
	"out_bank_paise" integer DEFAULT 0 NOT NULL,
	"receipts_paise" integer DEFAULT 0 NOT NULL,
	"payments_paise" integer DEFAULT 0 NOT NULL,
	"expected_cash_paise" integer DEFAULT 0 NOT NULL,
	"expected_bank_paise" integer DEFAULT 0 NOT NULL,
	"counted_cash_paise" integer,
	"counted_bank_paise" integer,
	"difference_note" text,
	"prepared_by" uuid,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"reviewed_by" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_closings_period_check" CHECK ("period_closings"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "period_closings_status_check" CHECK ("period_closings"."status" in ('draft', 'submitted', 'closed')),
	CONSTRAINT "period_closings_closed_check" CHECK ("period_closings"."status" <> 'closed' or ("period_closings"."reviewed_by" is not null and "period_closings"."closed_at" is not null and "period_closings"."counted_cash_paise" is not null and "period_closings"."counted_bank_paise" is not null))
);
--> statement-breakpoint
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_prepared_by_members_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_submitted_by_members_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_reviewed_by_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "period_closings_period_key" ON "period_closings" USING btree ("period");--> statement-breakpoint
CREATE INDEX "period_closings_prepared_by_idx" ON "period_closings" USING btree ("prepared_by");--> statement-breakpoint
CREATE INDEX "period_closings_submitted_by_idx" ON "period_closings" USING btree ("submitted_by");--> statement-breakpoint
CREATE INDEX "period_closings_reviewed_by_idx" ON "period_closings" USING btree ("reviewed_by");--> statement-breakpoint

-- A closed month takes no new cash entries dated in it, and a closing that is closed never changes.
CREATE FUNCTION ugff_check_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM period_closings
    WHERE status = 'closed' AND period = to_char(NEW.entry_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'the month % is closed', to_char(NEW.entry_date, 'YYYY-MM')
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER cash_entries_period_open
  BEFORE INSERT ON cash_entries
  FOR EACH ROW EXECUTE FUNCTION ugff_check_period_open();

CREATE FUNCTION ugff_keep_closed_closing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = 'closed' THEN
    RAISE EXCEPTION 'period_closings: a closing cannot be % once closed or at all', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER period_closings_keep_closed
  BEFORE UPDATE OR DELETE ON period_closings
  FOR EACH ROW EXECUTE FUNCTION ugff_keep_closed_closing();
