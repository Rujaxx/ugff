CREATE TRIGGER payment_allocations_no_delete
  BEFORE DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
