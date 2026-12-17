-- Forward-only migration: enable explicit '*' wildcard subscriptions and index pending rows per endpoint.

DO $$
DECLARE
  v_conname text;
  v_count integer;
BEGIN
  SELECT count(*), min(c.conname)
    INTO v_count, v_conname
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attname = 'event_type'
   WHERE c.conrelid = 'nexora.subscription'::regclass
     AND c.contype = 'c'
     AND c.conkey = ARRAY[a.attnum];

  IF v_count <> 1 THEN
    RAISE EXCEPTION
      'Expected exactly 1 CHECK constraint on nexora.subscription.event_type, found %',
      v_count;
  END IF;

  EXECUTE format('ALTER TABLE nexora.subscription DROP CONSTRAINT %I', v_conname);
END $$;

ALTER TABLE nexora.subscription
  ADD CONSTRAINT ck_subscription_event_type
  CHECK (event_type = '*' OR event_type ~ '^[A-Za-z0-9._:-]{1,120}$');

CREATE INDEX IF NOT EXISTS ix_delivery_endpoint_pending_id
  ON nexora.delivery (endpoint_id, id)
  WHERE status = 'PENDING';
