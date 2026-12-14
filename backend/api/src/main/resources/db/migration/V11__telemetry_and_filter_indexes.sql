-- B4 telemetry aggregations and filtered operational queries.
-- Additive indexes only; preserves immutable event.retry_horizon_at and V1-V10 invariants.

CREATE INDEX IF NOT EXISTS ix_delivery_workspace_status_created
    ON nexora.delivery (workspace_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_event_tenant_type_received
    ON nexora.event (workspace_id, application_id, event_type, received_at DESC, id DESC);
