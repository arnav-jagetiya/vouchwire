-- B0.4 outbound transport: preserve validated caller Content-Type on ingested events
-- so non-JSON payloads accepted with X-Nexora-Event-Type are not coerced on delivery.
-- Forward-only additive column with DEFAULT 'application/json' keeps existing V5 rows
-- and direct test inserts valid with zero table rewrite.

ALTER TABLE nexora.event
    ADD COLUMN content_type varchar(255) NOT NULL DEFAULT 'application/json';

ALTER TABLE nexora.event
    ADD CONSTRAINT ck_event_content_type
        CHECK (length(content_type) BETWEEN 1 AND 255 AND content_type !~ E'[\\r\\n]');
