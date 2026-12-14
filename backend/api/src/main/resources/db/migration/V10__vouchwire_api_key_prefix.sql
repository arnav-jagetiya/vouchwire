-- Vouchwire B3.1 (Option A): widen api_key.key_prefix constraint so newly issued keys
-- carry the vwk_live_ prefix while pre-rebrand nxk_live_ keys remain valid across upgrades.
DO $$
DECLARE
  constraint_row RECORD;
BEGIN
  FOR constraint_row IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'nexora.api_key'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%key_prefix%'
  LOOP
    EXECUTE format('ALTER TABLE nexora.api_key DROP CONSTRAINT %I', constraint_row.conname);
  END LOOP;
END $$;

ALTER TABLE nexora.api_key
  ADD CONSTRAINT ck_api_key_prefix CHECK (key_prefix ~ '^(vwk|nxk)_live_[0-9a-z]{8}$');
