-- B0.2 ingestion: canonical events, application-scoped idempotency,
-- transactional fanout deliveries and append-only attempt history.
--
-- Canonical event timestamp: received_at. It is the single origin for the
-- retry horizon (retry_horizon_at) and for every API read model.

CREATE TABLE IF NOT EXISTS nexora.event (
    id                 uuid PRIMARY KEY,
    workspace_id       uuid NOT NULL,
    application_id     uuid NOT NULL,
    event_type         varchar(120) NOT NULL,
    received_at        timestamptz NOT NULL,
    retry_horizon_at   timestamptz NOT NULL,
    payload_size_bytes integer NOT NULL,
    payload_sha256     varchar(64) NOT NULL,
    payload            bytea,
    payload_purged_at  timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_event_application FOREIGN KEY (application_id, workspace_id)
        REFERENCES nexora.application (id, workspace_id),
    CONSTRAINT ck_event_type CHECK (length(event_type) BETWEEN 1 AND 120),
    CONSTRAINT ck_event_payload_present
        CHECK (payload IS NOT NULL OR payload_purged_at IS NOT NULL),
    CONSTRAINT ck_event_payload_size
        CHECK (payload_size_bytes BETWEEN 1 AND 1048576),
    CONSTRAINT ck_event_payload_length
        CHECK (payload IS NULL OR octet_length(payload) = payload_size_bytes),
    CONSTRAINT ck_event_sha256 CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT ck_event_horizon_order CHECK (retry_horizon_at > received_at),
    CONSTRAINT ck_event_horizon_bounds CHECK (
        EXTRACT(EPOCH FROM (retry_horizon_at - received_at)) BETWEEN 3600 AND 259200)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_event_tenant
    ON nexora.event (id, workspace_id, application_id);
CREATE INDEX IF NOT EXISTS ix_event_application_received
    ON nexora.event (application_id, received_at DESC);
CREATE INDEX IF NOT EXISTS ix_event_workspace_received
    ON nexora.event (workspace_id, received_at DESC);

-- Application-scoped idempotency. The primary key is the duplicate-suppression
-- scope; the fingerprint detects key reuse with a different request body.
CREATE TABLE IF NOT EXISTS nexora.event_idempotency (
    application_id      uuid NOT NULL,
    workspace_id        uuid NOT NULL,
    idempotency_key     varchar(120) NOT NULL,
    request_fingerprint varchar(64) NOT NULL,
    event_id            uuid,
    created_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_event_idempotency PRIMARY KEY (application_id, idempotency_key),
    CONSTRAINT fk_event_idempotency_application FOREIGN KEY (application_id, workspace_id)
        REFERENCES nexora.application (id, workspace_id),
    CONSTRAINT fk_event_idempotency_event FOREIGN KEY (event_id)
        REFERENCES nexora.event (id),
    CONSTRAINT ck_event_idempotency_key CHECK (length(idempotency_key) BETWEEN 1 AND 120),
    CONSTRAINT ck_event_idempotency_fingerprint
        CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS ix_event_idempotency_workspace
    ON nexora.event_idempotency (workspace_id, created_at);

-- One delivery row per (event, active endpoint) created in the ingestion
-- transaction. Postgres rows are the durable queue; the worker claims them.
CREATE TABLE IF NOT EXISTS nexora.delivery (
    id                 uuid PRIMARY KEY,
    workspace_id       uuid NOT NULL,
    application_id     uuid NOT NULL,
    event_id           uuid NOT NULL,
    endpoint_id        uuid NOT NULL,
    replay_of_delivery_id uuid,
    status             varchar(16) NOT NULL DEFAULT 'PENDING',
    attempt_count      smallint NOT NULL DEFAULT 0,
    max_attempts       smallint NOT NULL DEFAULT 8,
    next_attempt_at    timestamptz,
    claimed_at         timestamptz,
    claim_version      integer NOT NULL DEFAULT 0,
    lease_expires_at   timestamptz,
    terminal_reason    varchar(64),
    last_status_code   integer,
    last_latency_ms    integer,
    last_error_category varchar(64),
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_delivery_event FOREIGN KEY (event_id, workspace_id, application_id)
        REFERENCES nexora.event (id, workspace_id, application_id),
    CONSTRAINT fk_delivery_endpoint FOREIGN KEY (endpoint_id, workspace_id, application_id)
        REFERENCES nexora.endpoint (id, workspace_id, application_id),
    CONSTRAINT ck_delivery_status
        CHECK (status IN ('PENDING', 'IN_FLIGHT', 'SUCCEEDED', 'FAILED')),
    CONSTRAINT ck_delivery_attempts
        CHECK (attempt_count BETWEEN 0 AND max_attempts),
    CONSTRAINT ck_delivery_max_attempts CHECK (max_attempts BETWEEN 1 AND 8),
    CONSTRAINT ck_delivery_pending_next_attempt
        CHECK (status <> 'PENDING' OR next_attempt_at IS NOT NULL),
    CONSTRAINT ck_delivery_in_flight_lease
        CHECK (status <> 'IN_FLIGHT' OR (claimed_at IS NOT NULL AND lease_expires_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_tenant
    ON nexora.delivery (id, workspace_id, application_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_once
    ON nexora.delivery (event_id, endpoint_id);
CREATE INDEX IF NOT EXISTS ix_delivery_claimable
    ON nexora.delivery (next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS ix_delivery_lease
    ON nexora.delivery (lease_expires_at) WHERE status = 'IN_FLIGHT';
CREATE INDEX IF NOT EXISTS ix_delivery_event ON nexora.delivery (event_id);
CREATE INDEX IF NOT EXISTS ix_delivery_endpoint ON nexora.delivery (endpoint_id);
CREATE INDEX IF NOT EXISTS ix_delivery_workspace_created
    ON nexora.delivery (workspace_id, created_at DESC);

ALTER TABLE nexora.delivery
    ADD CONSTRAINT fk_delivery_replay
    FOREIGN KEY (replay_of_delivery_id, workspace_id, application_id)
    REFERENCES nexora.delivery (id, workspace_id, application_id);

-- Append-only attempt history. An attempt row is written for every claim
-- (CLAIM_RESULT), every final outcome (SUCCEEDED / FAILED / LATE_SEND) and
-- every abandoned lease (ABANDONED). claimed_at is the real claim instant and
-- is preserved verbatim on the abandoned record.
CREATE TABLE IF NOT EXISTS nexora.delivery_attempt (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    application_id uuid NOT NULL,
    delivery_id  uuid NOT NULL,
    attempt_number smallint NOT NULL,
    claim_version  integer NOT NULL,
    claimed_at     timestamptz NOT NULL,
    finished_at    timestamptz,
    outcome        varchar(24) NOT NULL,
    status_code    integer,
    latency_ms     integer,
    error_category varchar(64),
    created_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_delivery_attempt_delivery
        FOREIGN KEY (delivery_id, workspace_id, application_id)
        REFERENCES nexora.delivery (id, workspace_id, application_id),
    CONSTRAINT uq_delivery_attempt_number UNIQUE (delivery_id, attempt_number),
    CONSTRAINT uq_delivery_attempt_outcome UNIQUE (delivery_id, claim_version, outcome),
    CONSTRAINT ck_delivery_attempt_outcome CHECK (outcome IN
        ('CLAIM_RESULT', 'SUCCEEDED', 'FAILED', 'ABANDONED', 'LATE_SEND')),
    CONSTRAINT ck_delivery_attempt_number CHECK (attempt_number >= 1),
    CONSTRAINT ck_delivery_attempt_finished
        CHECK (finished_at IS NULL OR finished_at >= claimed_at)
);

CREATE INDEX IF NOT EXISTS ix_delivery_attempt_delivery
    ON nexora.delivery_attempt (delivery_id, attempt_number);

CREATE OR REPLACE FUNCTION nexora.reject_attempt_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'delivery_attempt is append-only';
    END IF;
    IF coalesce(current_setting('nexora.allow_attempt_purge', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'delivery_attempt is append-only';
    END IF;
    RETURN OLD;
END
$fn$;

DROP TRIGGER IF EXISTS trg_delivery_attempt_append_only ON nexora.delivery_attempt;
CREATE TRIGGER trg_delivery_attempt_append_only
    BEFORE UPDATE OR DELETE ON nexora.delivery_attempt
    FOR EACH ROW EXECUTE FUNCTION nexora.reject_attempt_mutation();