-- NEXORA B0.1 secure foundation: application-bound machine credentials, application-scoped
-- endpoints, event-type subscriptions, encrypted Standard Webhooks signing secrets and the
-- workspace audit trail.
--
-- Integrity model: every child row carries (workspace_id, application_id) and references its
-- parent through a COMPOSITE foreign key, so a row can never point at an entity owned by a
-- different tenant. Each parent therefore gains a redundant UNIQUE (id, ...) anchor; the id
-- primary key already guarantees uniqueness and the extra index is what makes the composite FK
-- valid (Revision 3 parent-key matrix).

ALTER TABLE nexora.application
    ADD CONSTRAINT uq_application_id_workspace UNIQUE (id, workspace_id);

-- ---------------------------------------------------------------------------------------------
-- API keys (application-bound machine credentials)
-- ---------------------------------------------------------------------------------------------
-- Only a SHA-256 digest of the presented key is stored. The prefix is a non-secret display
-- handle used to find the candidate row before a constant-time digest comparison. Plaintext key
-- material is returned exactly once, at creation or rotation, and is never logged or persisted.
CREATE TABLE nexora.api_key (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id        uuid NOT NULL,
    application_id      uuid NOT NULL,
    name                varchar(120) NOT NULL CHECK (name ~ '^[^ ].{1,118}[^ ]$'),
    key_prefix          varchar(32) NOT NULL CHECK (key_prefix ~ '^nxk_live_[0-9a-z]{8}$'),
    key_hash            char(64) NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
    created_by          uuid NOT NULL REFERENCES nexora.user_account (id),
    created_at          timestamptz NOT NULL DEFAULT now(),
    last_used_at        timestamptz,
    revoked_at          timestamptz,
    replaced_by_key_id  uuid,
    UNIQUE (id, application_id, workspace_id),
    CONSTRAINT fk_api_key_application
        FOREIGN KEY (application_id, workspace_id)
        REFERENCES nexora.application (id, workspace_id)
        ON DELETE CASCADE,
    -- Application-scoped self reference: a replacement key must live in the same application
    -- and workspace as the key it replaced.
    CONSTRAINT fk_api_key_replaced_by
        FOREIGN KEY (replaced_by_key_id, application_id, workspace_id)
        REFERENCES nexora.api_key (id, application_id, workspace_id),
    CONSTRAINT ck_api_key_revoked_order
        CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX api_key_application_idx ON nexora.api_key (application_id, created_at DESC);
CREATE INDEX api_key_prefix_idx ON nexora.api_key (key_prefix);

-- ---------------------------------------------------------------------------------------------
-- Endpoints (application-scoped, SSRF-validated URLs)
-- ---------------------------------------------------------------------------------------------
-- Endpoints are soft-deleted so historical deliveries and attempts keep a resolvable target.
-- PAUSED stops new claims but is resumable; DISABLED is a deliberate stop (automatic on HTTP 410
-- or by an authorised administrator). Only ACTIVE endpoints receive fanout and claims.
CREATE TABLE nexora.endpoint (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id     uuid NOT NULL,
    application_id   uuid NOT NULL,
    name             varchar(120) NOT NULL CHECK (name ~ '^[^ ].{1,118}[^ ]$'),
    url              varchar(2048) NOT NULL CHECK (url ~ '^https://'),
    status           text NOT NULL DEFAULT 'ACTIVE'
                     CHECK (status IN ('ACTIVE', 'PAUSED', 'DISABLED', 'DELETED')),
    disabled_reason  varchar(40)
                     CHECK (disabled_reason IS NULL
                            OR disabled_reason IN ('HTTP_410', 'MANUAL', 'SECURITY')),
    created_by       uuid NOT NULL REFERENCES nexora.user_account (id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz,
    UNIQUE (id, application_id, workspace_id),
    CONSTRAINT fk_endpoint_application
        FOREIGN KEY (application_id, workspace_id)
        REFERENCES nexora.application (id, workspace_id)
        ON DELETE CASCADE,
    CONSTRAINT ck_endpoint_disabled_reason
        CHECK ((status = 'DISABLED') = (disabled_reason IS NOT NULL)),
    CONSTRAINT ck_endpoint_deleted
        CHECK ((status = 'DELETED') = (deleted_at IS NOT NULL))
);

CREATE INDEX endpoint_application_idx ON nexora.endpoint (application_id, created_at DESC);
CREATE INDEX endpoint_workspace_idx ON nexora.endpoint (workspace_id);
CREATE INDEX endpoint_dispatch_idx ON nexora.endpoint (application_id, status);

-- ---------------------------------------------------------------------------------------------
-- Endpoint signing secrets (AES-256-GCM, versioned keys, rotation overlap)
-- ---------------------------------------------------------------------------------------------
-- Multiple secrets may coexist per endpoint: during rotation the previous secret stays valid
-- until retired, and outgoing requests carry a signature for every active secret. Multiple rows
-- may share the same encryption key_version; there is deliberately NO uniqueness on
-- (endpoint_id, key_version).
CREATE TABLE nexora.endpoint_secret (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id     uuid NOT NULL,
    application_id   uuid NOT NULL,
    endpoint_id      uuid NOT NULL,
    key_version      integer NOT NULL CHECK (key_version > 0),
    nonce            bytea NOT NULL CHECK (octet_length(nonce) = 12),
    ciphertext       bytea NOT NULL CHECK (octet_length(ciphertext) >= 16),
    created_by       uuid NOT NULL REFERENCES nexora.user_account (id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    retired_at       timestamptz,
    UNIQUE (id, endpoint_id, application_id, workspace_id),
    CONSTRAINT fk_endpoint_secret_endpoint
        FOREIGN KEY (endpoint_id, application_id, workspace_id)
        REFERENCES nexora.endpoint (id, application_id, workspace_id)
        ON DELETE CASCADE,
    CONSTRAINT ck_endpoint_secret_retired_order
        CHECK (retired_at IS NULL OR retired_at >= created_at)
);

CREATE INDEX endpoint_secret_endpoint_idx
    ON nexora.endpoint_secret (endpoint_id, created_at DESC);
CREATE INDEX endpoint_secret_active_idx
    ON nexora.endpoint_secret (endpoint_id)
    WHERE retired_at IS NULL;

-- ---------------------------------------------------------------------------------------------
-- Subscriptions (which event types an endpoint receives)
-- ---------------------------------------------------------------------------------------------
-- An endpoint with no subscription row receives every event of its application (wildcard by
-- absence). A subscription narrows delivery to the named event type.
CREATE TABLE nexora.subscription (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id     uuid NOT NULL,
    application_id   uuid NOT NULL,
    endpoint_id      uuid NOT NULL,
    event_type       varchar(120) NOT NULL
                     CHECK (event_type ~ '^[A-Za-z0-9._:-]{1,120}$'),
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (endpoint_id, event_type),
    CONSTRAINT fk_subscription_endpoint
        FOREIGN KEY (endpoint_id, application_id, workspace_id)
        REFERENCES nexora.endpoint (id, application_id, workspace_id)
        ON DELETE CASCADE
);

CREATE INDEX subscription_application_event_idx
    ON nexora.subscription (application_id, event_type);

-- ---------------------------------------------------------------------------------------------
-- Audit trail (workspace-scoped, append-only by contract)
-- ---------------------------------------------------------------------------------------------
-- Administrative and security-relevant actions append here. The application role is granted
-- INSERT and SELECT only; there is no UPDATE or DELETE path for normal operation, and purge is
-- performed exclusively by the maintenance function at the end of the retention window.
CREATE TABLE nexora.audit_event (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id     uuid NOT NULL REFERENCES nexora.workspace (id) ON DELETE CASCADE,
    actor_kind       text NOT NULL CHECK (actor_kind IN ('USER', 'API_KEY', 'SYSTEM')),
    actor_id         uuid,
    action           varchar(80) NOT NULL CHECK (action ~ '^[a-z0-9_.]+$'),
    target_type      varchar(40),
    target_id        uuid,
    metadata         jsonb NOT NULL DEFAULT '{}'::jsonb
                     CHECK (jsonb_typeof(metadata) = 'object'),
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_event_workspace_idx
    ON nexora.audit_event (workspace_id, created_at DESC);
CREATE INDEX audit_event_target_idx
    ON nexora.audit_event (target_type, target_id);

REVOKE UPDATE, DELETE ON nexora.audit_event FROM PUBLIC;