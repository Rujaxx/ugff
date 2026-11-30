-- A payment's allocations never exceed its amount, and a due is never over-allocated.
-- Checked at COMMIT (deferred), so a transaction may pass through a temporary excess.
-- The parent rows are locked with FOR NO KEY UPDATE (it does not clash with the foreign-key
-- locks the inserts themselves take, so no deadlock) so two concurrent commits are serialised
-- and the second one sees the first one's rows.
CREATE FUNCTION ugff_check_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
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
    WHERE payment_id = NEW.payment_id;
  IF allocated > payment_amount THEN
    RAISE EXCEPTION 'allocations (%) exceed payment % amount (%)',
      allocated, NEW.payment_id, payment_amount USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM(amount_paise), 0) INTO allocated FROM payment_allocations
    WHERE due_id = NEW.due_id;
  IF allocated > due_amount THEN
    RAISE EXCEPTION 'allocations (%) exceed due % amount (%)',
      allocated, NEW.due_id, due_amount USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER payment_allocations_check
  AFTER INSERT OR UPDATE ON payment_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ugff_check_allocations();
