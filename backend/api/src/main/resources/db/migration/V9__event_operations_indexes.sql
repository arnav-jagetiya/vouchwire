-- B2 event operations & bounded-session performance indexes.
-- Additive indexes only; preserves immutable event.retry_horizon_at and V1-V8 invariants.

CREATE INDEX IF NOT EXISTS ix_event_tenant_received
    ON nexora.event (workspace_id, application_id, received_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_delivery_tenant_created
    ON nexora.delivery (workspace_id, application_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_delivery_tenant_status_created
    ON nexora.delivery (workspace_id, application_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_delivery_tenant_endpoint_created
    ON nexora.delivery (workspace_id, application_id, endpoint_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_audit_event_workspace_keyset
    ON nexora.audit_event (workspace_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_user_session_user_recent
    ON nexora.user_session (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_user_session_expires
    ON nexora.user_session (expires_at, last_seen_at);
