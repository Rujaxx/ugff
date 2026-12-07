ALTER TABLE "payment_allocations" ADD COLUMN "reversed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD COLUMN "reversed_by_correction_id" uuid;
--> statement-breakpoint
-- Allocations are kept when a payment is corrected: the row is marked reversed, never deleted.
-- The "exceeds" checks count live rows only, and DELETE is refused.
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
    WHERE due_id = NEW.due_id AND reversed_at IS NULL;
  IF allocated > due_amount THEN
    RAISE EXCEPTION 'allocations (%) exceed due % amount (%)',
      allocated, NEW.due_id, due_amount USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_no_delete
  BEFORE DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
