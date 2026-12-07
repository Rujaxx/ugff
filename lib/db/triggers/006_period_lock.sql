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
