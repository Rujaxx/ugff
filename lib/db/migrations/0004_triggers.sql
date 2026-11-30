-- Generated from lib/db/triggers/*.sql (concatenated in file order). Edit those files, not this one.
--> statement-breakpoint
-- cash_entries and audit_log are insert-only: UPDATE, DELETE and TRUNCATE all raise (AT-12).
CREATE FUNCTION ugff_forbid_modify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is insert-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER cash_entries_insert_only
  BEFORE UPDATE OR DELETE ON cash_entries
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
CREATE TRIGGER cash_entries_no_truncate
  BEFORE TRUNCATE ON cash_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ugff_forbid_modify();

CREATE TRIGGER audit_log_insert_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION ugff_forbid_modify();
--> statement-breakpoint
-- payments and loan_repayments: rows are never deleted, and UPDATE may change only the
-- verification columns. Every other column (amount, method, dates, who recorded it, links)
-- is frozen; a correction is a new reversing row.
CREATE FUNCTION ugff_restrict_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allowed text[] := ARRAY[
    'status', 'verified_by', 'verified_at', 'verified_via',
    'member_response', 'dispute_note', 'receipt_no'
  ];
BEGIN
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
    RAISE EXCEPTION '% rows are append-only: only % may be updated', TG_TABLE_NAME, allowed
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ugff_forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be deleted or truncated', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER payments_restrict_update
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION ugff_restrict_update();
CREATE TRIGGER payments_no_delete
  BEFORE DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_delete();
CREATE TRIGGER payments_no_truncate
  BEFORE TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION ugff_forbid_delete();

CREATE TRIGGER loan_repayments_restrict_update
  BEFORE UPDATE ON loan_repayments
  FOR EACH ROW EXECUTE FUNCTION ugff_restrict_update();
CREATE TRIGGER loan_repayments_no_delete
  BEFORE DELETE ON loan_repayments
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_delete();
CREATE TRIGGER loan_repayments_no_truncate
  BEFORE TRUNCATE ON loan_repayments
  FOR EACH STATEMENT EXECUTE FUNCTION ugff_forbid_delete();
--> statement-breakpoint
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
