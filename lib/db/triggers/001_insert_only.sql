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
