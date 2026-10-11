-- Require clients on all new trips and prevent removing a client from trips
-- that already have one. Existing historical rows without a client remain
-- readable and can be repaired without blocking unrelated trip updates.
CREATE OR REPLACE FUNCTION enforce_trip_client() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."clientId" IS NULL THEN
    RAISE EXCEPTION 'A client is required for every new trip';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."clientId" IS NOT NULL AND NEW."clientId" IS NULL THEN
    RAISE EXCEPTION 'A trip client cannot be removed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Trip_client_required"
  BEFORE INSERT OR UPDATE OF "clientId" ON "Trip"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_trip_client();
