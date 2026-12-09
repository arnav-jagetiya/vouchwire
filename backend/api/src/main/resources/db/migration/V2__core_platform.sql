-- NEXORA core platform: identity, workspaces (tenants), memberships, browser sessions,
-- application registrations. PostgreSQL is the system of record; every table lives in the
-- dedicated nexora schema (ADR-0002). Forward-only: later migrations may alter these objects
-- but never rewrite this file.

CREATE TABLE nexora.user_account (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    username      varchar(32) NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,32}$'),
    display_name  varchar(120) NOT NULL CHECK (display_name ~ '^[^ ].{1,118}[^ ]$'),
    password_hash text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE nexora.workspace (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       varchar(120) NOT NULL CHECK (name ~ '^[^ ].{1,118}[^ ]$'),
    slug       varchar(64) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    created_by uuid NOT NULL REFERENCES nexora.user_account (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Workspace membership defines the tenant boundary. Roles are coarse platform roles:
-- OWNER administers membership, MAINTAINER manages applications, VIEWER is read-only.
CREATE TABLE nexora.workspace_member (
    workspace_id uuid NOT NULL REFERENCES nexora.workspace (id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES nexora.user_account (id) ON DELETE CASCADE,
    role         text NOT NULL CHECK (role IN ('OWNER', 'MAINTAINER', 'VIEWER')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX workspace_member_user_idx ON nexora.workspace_member (user_id);

-- Browser-session tokens are stored as SHA-256 hex digests only; the raw token exists
-- solely inside the HttpOnly cookie (ADR-0005). Revocation is a hard delete.
CREATE TABLE nexora.user_session (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES nexora.user_account (id) ON DELETE CASCADE,
    token_hash   char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    expires_at   timestamptz NOT NULL,
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at)
);

CREATE INDEX user_session_user_idx ON nexora.user_session (user_id);

-- Applications are registered under exactly one workspace; the unique workspace+slug key is
-- the anchor for ingestion/delivery integrity in later batches (ON DELETE CASCADE is a
-- development-phase simplification, documented in docs/architecture/data-model.md).
CREATE TABLE nexora.application (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES nexora.workspace (id) ON DELETE CASCADE,
    name         varchar(120) NOT NULL CHECK (name ~ '^[^ ].{1,118}[^ ]$'),
    slug         varchar(64) NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    enabled      boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, slug)
);

CREATE INDEX application_workspace_idx ON nexora.application (workspace_id);
