-- Audit D-1/D-2: every workspace that exists must keep at least one OWNER member.
-- Enforced at the database boundary so no application path or race can bypass it. The check is a
-- DEFERRED constraint trigger evaluated at COMMIT: within a transaction ownership may be handed
-- over freely (transfer + remove); only the committed end state must satisfy the invariant.
-- Deleting the workspace itself cascades its members and passes: the guard is "if the workspace
-- exists, it has an owner".

CREATE FUNCTION nexora.assert_workspace_has_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nexora.workspace WHERE id = COALESCE(NEW.workspace_id, OLD.workspace_id))
  THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM nexora.workspace_member
    WHERE workspace_id = COALESCE(NEW.workspace_id, OLD.workspace_id) AND role = 'OWNER'
  ) THEN
    RAISE EXCEPTION 'workspace % must retain at least one OWNER',
        COALESCE(NEW.workspace_id, OLD.workspace_id)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$trigger$;

CREATE CONSTRAINT TRIGGER workspace_has_owner
AFTER INSERT OR UPDATE OR DELETE ON nexora.workspace_member
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION nexora.assert_workspace_has_owner();
