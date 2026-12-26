-- M9-B (GATE-PAYLOAD-RETENTION): Partial index supporting bounded batch scans
-- for unpurged events eligible for retention cleanup without full-table scans.

CREATE INDEX IF NOT EXISTS ix_event_unpurged_received
    ON nexora.event (received_at)
    WHERE payload_purged_at IS NULL;
