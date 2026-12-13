# System architecture overview

**Project tier:** Tier 3  
**Current environment:** Local Development  
**Governing ADRs:** [ADR-0001](adr/ADR-0001-modular-monolith-with-independent-worker.md)–[ADR-0006](adr/ADR-0006-outbound-delivery-transport-and-ssrf-pinning.md)

## 1. Conceptual architecture

### Core capabilities

The approved responsibilities are identity/access, event intake, endpoint policy, delivery orchestration, immutable attempt evidence, recovery operations, and operational query. Batch 1 implements shared platform boundaries only; these product capabilities are not represented by empty packages or pretend behavior.

### Primary workflows

```mermaid
flowchart LR
  B[React SPA] -->|/actuator readiness| A[NEXORA API\nmodular monolith]
  B -. future /api/v1 product contracts .-> A
  A -->|JDBC / Flyway| P[(PostgreSQL)]
  W[Independent delivery worker shell] -->|JDBC / Flyway| P
  W -. later: guarded outbound delivery .-> E[Customer endpoints]
```

Current runtime behavior is startup, migration, health/readiness, correlated request handling, and frontend presentation. Outbound delivery, tenant-scoped workflows, and event operations are later approved work.

### Authoritative boundaries

- Transport DTOs allowlist and validate untrusted fields before application services.
- Future authenticated context supplies tenant identity; every tenant-owned query must include it.
- Future PostgreSQL constraints/transactions own final integrity, idempotency, and concurrency guarantees.
- Events and attempts will be append-only. Delivery is at-least-once; retry continues a delivery and replay creates new records.
- No outbound request is permitted until the SSRF trust boundary in [Security architecture](../security/threat-model.md) is implemented.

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

Collection endpoints (`GET /api/v1/workspaces`, `GET /api/v1/workspaces/{id}/members`, `GET /api/v1/workspaces/{id}/applications`) are bounded: they return at most 100 rows in deterministic order (`created_at` ascending with a primary-key tie-break). Clients must not treat an unpaginated listing as the complete contents of the collection; cursor pagination is deferred to Batch 3.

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
- **Worker:** separate non-web Java process; Batch 1 has no scheduling, claiming, or outbound HTTP behavior.
- **PostgreSQL:** authoritative store; Flyway migrations are forward-only and tested on real PostgreSQL.
- **Web:** production assets are served by an unprivileged nginx container with security headers and `/api/v1` reverse proxying; development uses the Vite dev server (Compose profile `dev`) with `/api` and `/actuator` proxying, and production assets are checked with a Vite build.
- **Compose:** one local network, a persistent PostgreSQL volume, non-root application containers, and health dependencies.

### Environment differences

Local Development may expose detailed health only under an explicitly selected local profile. Docker/default profiles hide health details and stack traces. Demonstration, beta, and production require separate approved configuration and verification. No trusted proxy, public rate limiting, backup/restore, RTO/RPO, multi-replica coordination, or production security claim is made in Batch 1.

## 4. Data and migrations

PostgreSQL uses the `nexora` schema namespace. `V1` establishes that namespace and intentionally creates no product tables before tenancy, immutability, idempotency, and transactional requirements are implemented. Applied migrations are never edited; fixes are new forward migrations. Integration tests assert actual Flyway history and database-backed readiness, not mocked persistence.

## 5. Current security limits

Authentication, tenant resolution, browser sessions, machine credentials, payload encryption, public rate limiting, SSRF enforcement, and recovery drills are not implemented. No current product endpoint accepts tenant mutations and the worker performs no outbound request. These are explicit deferred controls, not implied existing guarantees; see [Threat model and security boundaries](../security/threat-model.md).
