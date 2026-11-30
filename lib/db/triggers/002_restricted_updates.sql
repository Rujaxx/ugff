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
