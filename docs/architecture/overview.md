# System architecture overview

**Project tier:** Tier 3  
**Current environment:** Local Development  
**Governing ADRs:** [ADR-0001](adr/ADR-0001-modular-monolith-with-independent-worker.md)–[ADR-0012](adr/ADR-0012-abyssal-observatory-tokens-and-shell.md)

## 1. Conceptual architecture

### Core capabilities

Vouchwire implements: identity and workspace RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), encrypted HTTPS endpoint management and explicit `'*'` wildcard subscription filters (`V13`), signing-secret rotation/retirement backed by a multi-version AES-256-GCM `EncryptionKeyRing` (`V12`) with bounded idempotent re-encryption (`DISABLED`/`DRY_RUN`/`EXECUTE`), application-scoped ingestion API keys (`vwk_live_*`, with pre-1.0 `nxk_live_*` read/auth bridge), throttled database session validation (`NX-DEF-003`), fail-closed trusted-proxy ingress and `Secure` CSRF cookie handling (`NX-DEF-007`), `application.enabled` operational freeze and `ENDPOINT_DELETED` cleanup, idempotent event ingestion, PostgreSQL-coordinated delivery fanout, reliable `SKIP LOCKED` worker claiming, `claim_version` fencing, `retry_horizon_at`, and `ABANDONED`/`LATE_SEND` attempt history (`V5`, `V7`), IANA/Netty SSRF-pinned HTTPS outbound dispatch (`V8`), operational keyset-paginated read models & recovery mutations (`V9`), Vouchwire prefix/identity updates (`V10`), 24h UTC snapshot telemetry buckets (`V11`), the build-time fail-closed `/evidence` Engineering Evidence Centre (`Batch B`), the Reset 06 design system (`M1`–`M5`, `Charcoal Slate` & `Warm Alabaster` tokens, `Space Grotesk` / `Newsreader` / `IBM Plex Mono`, unified public/operational chrome, building on `ADR-0012`), and an isolated local demonstration environment (`demo/`). Delivery is explicitly at-least-once; Vouchwire has never been deployed to production.

### Primary workflows

```mermaid
flowchart LR
  B["React SPA (Console & Inspector)"] -->|/api/v1 sessions, ops, admin| A[Vouchwire API modular monolith]
  P_APP[Producer Client] -->|"POST /api/v1/events (Bearer vwk_live_)"| A
  A -->|JDBC / Flyway V1-V13| P[(PostgreSQL — schema nexora)]
  W[Independent delivery worker] -->|SKIP LOCKED claims & fenced attempts| P
  W -->|Bounded Netty DNS + IP-pinned HTTPS| E[Customer endpoints]
```

### Authoritative boundaries

- Transport DTOs allowlist and validate untrusted fields (`@JsonIgnoreProperties(ignoreUnknown = false)` where required) before application services.
- Authenticated context supplies tenant identity server-side (`User` cookie session `vouchwire_session` or `vwk_live_`/`nxk_live_` key digest); every authoritative query/mutation carries explicit workspace and application predicates.
- PostgreSQL constraints, deferred owner triggers (`V3`), composite tenant foreign keys (`V4`–`V6`), and append-only `delivery_attempt` / `audit_event` protections own integrity, idempotency, and single-lineage replay concurrency (`uq_delivery_replay_child`).
- Delivery is at-least-once; retry continues the existing delivery within immutable `event.retry_horizon_at`; replay creates a chained child delivery inheriting the same `event.retry_horizon_at`.
- Endpoint registration, `DISABLED -> ACTIVE` reactivation, and worker dispatch share the single `BoundedNettyDnsResolver` + IANA two-stage `IpAddressPolicy` in `vouchwire-core`.

## 2. Logical architecture

### Backend

`backend/` is a Maven reactor containing framework-independent `core` plus executable `api` and `delivery-worker` modules. Shared infrastructure (configuration, correlation, logging, database pooling, health, errors) remains separate from future feature domain logic. Domain dependencies point inward:

`transport/DTO → application/use case → domain invariant ← persistence/integration adapter`

Controllers never pass persistence entities or raw request maps into domain code. Shared migration SQL has one authoritative location and is packaged into both runtime artifacts.

### Frontend

- `features/` owns route-specific views and server-state handling.
- `components/` contains domain-agnostic primitives and the application shell.
- `lib/api.ts` is the centralized typed client with runtime response validation, error normalization, and cancellation.
- UI state stays near its owner; remote state is not mirrored into a global client store.
- Secondary routes are lazy-loaded to protect initial bundle budgets.

### API and errors

Product contracts use `/api/v1`; operational probes use `/actuator`. Errors follow Playbook modules 18 and 21:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields require attention.",
    "correlationId": "2c4f985b-bb86-4c77-a2f0-e3bc7317b8c6",
    "details": [{ "field": "name", "reason": "must not be blank" }]
  }
}
```

`details` is present for actionable field errors. Malformed JSON, unknown fields, type mismatches, unknown resources, unsupported methods, and unexpected faults use stable codes and safe messages. Every response carries `X-Request-ID`; valid incoming IDs are accepted, otherwise a server ID is generated. Unexpected faults are logged with the same ID and no request body, query string, credentials, or cookies.

Bounded collection endpoints (`GET /api/v1/workspaces`, `GET /api/v1/workspaces/{id}/members`, `GET /api/v1/workspaces/{id}/applications`) return at most 100 rows ordered deterministically (`created_at DESC, id DESC`). High-volume operational endpoints (`/events`, `/deliveries`, `/audit-events`) use keyset cursor pagination (`(timestamp, id) < (?, ?)` bounded to `1..100`) returning opaque Base64URL `nextCursor` tokens and `400 INVALID_CURSOR` on malformed cursors per [ADR-0007](adr/ADR-0007-operations-console-replay-lineage-and-shared-ssrf.md).

### Frontend state and theming

`ThemeProvider` resolves `light | dark | system`, subscribes to OS changes, validates stored input, and persists only explicit choices. System is the default. Primitive and semantic CSS tokens own color, typography, spacing, radii, elevation, and motion. Async views implement loading, error, empty, success, and degraded states where relevant.

## 3. Physical architecture

### Repository domains

| Domain                          | Location                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| Governance and metadata         | Root manifests, `README.md`, `CHANGELOG.md`, `VERSION`, `LICENSE`, environment/editor configuration |
| Core source                     | `backend/core`, `backend/api`, `backend/delivery-worker`, `frontend/src`                            |
| Isolated demo (non-prod)        | `demo/seeder`, `demo/runtime`, `demo/receiver`, `compose.demo.yaml`                                 |
| Supporting assets and templates | `docs/`, `assets/` registers, design tokens and media                                               |
| Verification and operations     | Colocated tests, `.github/workflows/`, `compose.yaml`, Dockerfiles, verification docs               |

### Runtime topology

- **API:** Spring Boot on port 8080; Actuator liveness and database-backed readiness.
- **Worker:** separate non-web Java process; executes bounded delivery concurrency, lease reaper, and outbound HTTP dispatch when `vouchwire.delivery.worker.enabled=true` and `B0_SECRET_ENCRYPTION_KEY` is provided (defaults to disabled `false` for safety).
- **PostgreSQL:** authoritative store; retains the internal `nexora` PostgreSQL schema namespace across forward-only Flyway migrations `V1`–`V13` per [ADR-0008](adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md), [ADR-0009](adr/ADR-0009-public-surface-telemetry-and-design-system.md), and [ADR-0010](adr/ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md), tested on real PostgreSQL.
- **Web:** production assets are served by an unprivileged nginx container with security headers and `/api/v1` reverse proxying; development uses the Vite dev server (Compose profile `dev`) with `/api` and `/actuator` proxying, and production assets are checked with a Vite build.
- **Compose:** one local network, a persistent PostgreSQL volume, non-root application containers, and health dependencies. (Demo stack `compose.demo.yaml` runs strictly isolated with an `internal: true` egress network and zero demo classes in production images.)

### Environment differences

Local Development may expose detailed health only under an explicitly selected local profile. Docker/default profiles hide health details and stack traces. Staging, beta, and production require separate approved configuration and verification. No trusted proxy, production network egress firewalling, multi-replica coordination, backup/restore, RTO/RPO, or go-live claim is made locally.

## 4. Data and migrations

PostgreSQL retains the internal `nexora` schema namespace across forward-only Flyway migrations `V1`–`V13` (`V1`–`V9` preserved unmodified with identical checksums per [ADR-0008](adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md), `V10` widening `ck_api_key_prefix` for `vwk_live_` alongside `nxk_live_`, `V11` adding `ix_delivery_workspace_status_created` / `ix_event_tenant_type_received` per [ADR-0009](adr/ADR-0009-public-surface-telemetry-and-design-system.md), `V12` adding `endpoint_secret.encryption_key_version` to separate AES key versions from per-endpoint rotation `key_version`, and `V13` widening `ck_subscription_event_type` for explicit `'*'` wildcard filters plus `ix_delivery_endpoint_pending_id` per [ADR-0010](adr/ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md)). Applied migrations are never edited.

## 5. Current deployment and scale boundaries

Application-level authentication, RBAC, AES-GCM `EncryptionKeyRing` secret encryption and re-encryption, `vwk_live_` keys, SSRF/IANA validation, bounded DNS pinning, reliable claiming, operational recovery, `NX-DEF-003` throttled session activity writes, and `NX-DEF-007` `TrustedProxyFilter` + `Secure` `XSRF-TOKEN` customizer are implemented and verified locally. Open pre-production infrastructure and operational gates remain: network-level egress firewalling (`GATE-EGRESS-FW`), production ingress CIDR/host/TLS deployment configuration (`GATE-PROD-DEPLOY-TLS`), multi-replica distributed rate-limit coordination (`GATE-DISTRIBUTED-LIMITS`), scheduled payload retention purge (`GATE-PAYLOAD-RETENTION`), metrics/worker-lag alerting (`GATE-OBS-ALERTING`), backup/restore RTO/RPO drills (`GATE-BACKUP-DRILL`), account self-service (`GATE-ACCOUNT-SELF-SERVICE`), and manual desktop screen-reader/200%-zoom verification (`GATE-MANUAL-AT` / `M6-GAP-06`); see [Threat model and security boundaries](../security/threat-model.md) and [Verification](../quality/verification.md).
