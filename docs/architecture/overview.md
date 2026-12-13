# System architecture overview

**Project tier:** Tier 3  
**Current environment:** Local Development  
**Governing ADRs:** [ADR-0001](adr/ADR-0001-modular-monolith-with-independent-worker.md)–[ADR-0007](adr/ADR-0007-operations-console-replay-lineage-and-shared-ssrf.md)

## 1. Conceptual architecture

### Core capabilities

NEXORA implements: identity and workspace RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), encrypted HTTPS endpoint management and subscription filters, signing-secret rotation/retirement, application-scoped ingestion API keys, idempotent event ingestion, PostgreSQL-coordinated delivery fanout, reliable `SKIP LOCKED` worker claiming/fencing/reaping/retries (`V7`), IANA/Netty SSRF-pinned HTTPS outbound dispatch (`V8`), operational keyset-paginated read models & recovery mutations (`V9`), and the Aurora Instrument Application Console and Delivery Inspector UI (`B1` + `B2`).

### Primary workflows

```mermaid
flowchart LR
  B["React SPA (Console & Inspector)"] -->|/api/v1 sessions, ops, admin| A[NEXORA API modular monolith]
  P_APP[Producer Client] -->|"POST /api/v1/events (Bearer nxk_live_)"| A
  A -->|JDBC / Flyway V1-V9| P[(PostgreSQL)]
  W[Independent delivery worker] -->|SKIP LOCKED claims & fenced attempts| P
  W -->|Bounded Netty DNS + IP-pinned HTTPS| E[Customer endpoints]
```

### Authoritative boundaries

- Transport DTOs allowlist and validate untrusted fields (`@JsonIgnoreProperties(ignoreUnknown = false)` where required) before application services.
- Authenticated context supplies tenant identity server-side (`User` cookie session or `nxk_live_` key digest); every authoritative query/mutation carries explicit workspace and application predicates.
- PostgreSQL constraints, deferred owner triggers (`V3`), composite tenant foreign keys (`V4`–`V6`), and append-only `delivery_attempt` / `audit_event` protections own integrity, idempotency, and single-lineage replay concurrency (`uq_delivery_replay_child`).
- Delivery is at-least-once; retry continues the existing delivery within immutable `event.retry_horizon_at`; replay creates a chained child delivery inheriting the same `event.retry_horizon_at`.
- Endpoint registration, `DISABLED -> ACTIVE` reactivation, and worker dispatch share the single `BoundedNettyDnsResolver` + IANA two-stage `IpAddressPolicy` in `nexora-core`.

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

| Domain | Location |
| --- | --- |
| Governance and metadata | Root manifests, `README.md`, `CHANGELOG.md`, `VERSION`, `LICENSE`, environment/editor configuration |
| Core source | `backend/core`, `backend/api`, `backend/delivery-worker`, `frontend/src` |
| Supporting assets and templates | `docs/`, `assets/` registers, design tokens and media |
| Verification and operations | Colocated tests, `.github/workflows/`, `compose.yaml`, Dockerfiles, verification docs |

### Runtime topology

- **API:** Spring Boot on port 8080; Actuator liveness and database-backed readiness.
- **Worker:** separate non-web Java process; executes bounded delivery concurrency, lease reaper, and outbound HTTP dispatch when `nexora.delivery.worker.enabled=true` and `B0_SECRET_ENCRYPTION_KEY` is provided (defaults to disabled `false` for safety).
- **PostgreSQL:** authoritative store; Flyway migrations `V1`–`V9` are forward-only and tested on real PostgreSQL.
- **Web:** production assets are served by an unprivileged nginx container with security headers and `/api/v1` reverse proxying; development uses the Vite dev server (Compose profile `dev`) with `/api` and `/actuator` proxying, and production assets are checked with a Vite build.
- **Compose:** one local network, a persistent PostgreSQL volume, non-root application containers, and health dependencies.

### Environment differences

Local Development may expose detailed health only under an explicitly selected local profile. Docker/default profiles hide health details and stack traces. Staging, beta, and production require separate approved configuration and verification. No trusted proxy, production network egress firewalling, multi-replica coordination, backup/restore, RTO/RPO, or go-live claim is made locally.

## 4. Data and migrations

PostgreSQL uses the `nexora` schema namespace across forward-only Flyway migrations `V1`–`V9` (schema, core platform/RBAC/sessions, deferred owner trigger, API keys/endpoints/secrets/audit, event ingestion & attempt history, replay uniqueness & composite idempotency FK, V7 abandoned/late-send coexistence, `V8` event `content_type`, and `V9` keyset/session indexes). Applied migrations are never edited.

## 5. Current deployment and scale boundaries

Application-level authentication, RBAC, AES-GCM secret encryption, `nxk_live_` keys, SSRF/IANA validation, bounded DNS pinning, reliable claiming, and operational recovery are implemented and verified locally. Network-level egress firewalling (`NetworkPolicy`/VPC), external TLS reverse-proxy trusted headers/`NX-DEF-007`, `NX-DEF-003` throttled session touches, and multi-replica rate-limit coordination remain mandatory pre-production deployment gates; see [Threat model and security boundaries](../security/threat-model.md).
