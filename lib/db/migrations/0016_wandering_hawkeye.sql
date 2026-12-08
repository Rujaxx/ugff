DROP INDEX "payment_allocations_payment_due_key";--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD COLUMN "kind" text DEFAULT 'due' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_payment_due_key" ON "payment_allocations" USING btree ("payment_id","due_id","kind");--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_kind_check" CHECK ("payment_allocations"."kind" in ('due', 'late_fee'));--> statement-breakpoint
-- A late fee is paid through the same allocation rows. The month's own limit counts only
-- contribution rows; how much fee a month has earned depends on dates, so the service checks it.
CREATE OR REPLACE FUNCTION ugff_check_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  payment_amount integer;
  due_amount integer;
  allocated bigint;
BEGIN
  SELECT amount_paise INTO payment_amount FROM payments
    WHERE id = NEW.payment_id FOR NO KEY UPDATE;
  SELECT amount_due_paise INTO due_amount FROM dues
    WHERE id = NEW.due_id FOR NO KEY UPDATE;

  SELECT COALESCE(SUM(amount_paise), 0) INTO allocated FROM payment_allocations
    WHERE payment_id = NEW.payment_id AND reversed_at IS NULL;
  IF allocated > payment_amount THEN
    RAISE EXCEPTION 'allocations (%) exceed payment % amount (%)',
      allocated, NEW.payment_id, payment_amount USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM(amount_paise), 0) INTO allocated FROM payment_allocations
    WHERE due_id = NEW.due_id AND kind = NEW.kind AND reversed_at IS NULL;
  IF NEW.kind = 'due' THEN
    IF allocated > due_amount THEN
      RAISE EXCEPTION 'allocations (%) exceed due % amount (%)',
        allocated, NEW.due_id, due_amount USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;
