# Vouchwire

**Every event accounted for. Every delivery understood.**

Vouchwire is an outbound-first Webhook Delivery & Event Reliability platform ("Every event accounted for. Every delivery understood.").

The repository currently implements:

- **Core Platform & Security Foundation (`B0.1`–`B0.2`):** HttpOnly cookie-backed browser sessions with CSRF double-submit, multi-tenant workspaces & RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), encrypted signing secrets, application-scoped ingestion API keys (`vwk_live_*`, with pre-1.0 `nxk_live_*` read/auth bridge per `ADR-0008`), idempotent event ingestion (`POST /api/v1/events`), and transactional delivery fanout.
- **Reliable Delivery Engine & Secure Outbound Transport (`B0.3`–`B0.4`):** PostgreSQL `FOR UPDATE SKIP LOCKED` lease claiming, claim-version fencing, append-only attempt history (`CLAIM_RESULT`, `ABANDONED`, `LATE_SEND`, `SUCCEEDED`, `FAILED`), immutable `event.retry_horizon_at`, bundled IANA two-stage SSRF policy, Netty async DNS pinning, and Apache HttpClient 5.5.1 Standard Webhooks dispatch (worker disabled by default unless explicitly configured with `B0_SECRET_ENCRYPTION_KEY`).
- **Reset 06 Web, Evidence Centre & Operations Console (`B1`–`B4`, `Batch B`–`Batch C`, `M1`–`M5`, `M7.1`):** Smart public `/` landing page + interactive browser-only Delivery Playground (`/playground`) + searchable Docs Hub (`/docs`) + build-time fail-closed Engineering Evidence Centre (`/evidence`), Light/Dark/System (`Charcoal Slate` & `Warm Alabaster`, `Space Grotesk` / `Newsreader` / `IBM Plex Mono`) accessibility-verified UI strictly built on two-layer semantic tokens, full **Application Console** (live 24h summary pills, API keys, HTTPS endpoints with `PATCH` editing & SSRF-pinned `Test Ping`, Events Browser, `'*'` wildcard & scoped subscriptions (`V13`), signing-secret rollover/retirement backed by multi-version `EncryptionKeyRing` (`V12`) with bounded idempotent re-encryption, `application.enabled` freeze, `ConfirmDialog` safety prompts, `?tab=send` Guided First-Webhook Onboarding, debounced audit log), flagship **Delivery Inspector** (cursor-paginated streams, `64 KiB` safe UTF-8/JSON payload preview, interactive replay-lineage SVG graph, retry-now, single/batch replay, and `SECURITY` endpoint revalidation), fail-closed `TrustedProxyFilter` + `Secure` CSRF cookie customizer + throttled session validation, and an **isolated synthetic demo environment** (`compose.demo.yaml`).

Delivery is explicitly at-least-once. Vouchwire has never been deployed to production; no deployment or production-readiness claim is made from local checks. See [Verification](docs/quality/verification.md) and [Threat model](docs/security/threat-model.md) for mandatory pre-production gates (including production network egress firewalling and manual screen-reader/200%-zoom verification).

## Architecture

- **Core (`backend/core`):** framework-independent security, Standard Webhooks signing, IANA SSRF IP/URL validation, and `BoundedNettyDnsResolver` shared cleanly across both JVM processes.
- **API (`backend/api`):** Java 21, Spring Boot, Maven; modular monolith serving versioned `/api/v1` REST contracts, cursor-paginated operational views, and recovery operations.
- **Delivery worker (`backend/delivery-worker`):** independently executable Java 21 Spring Boot process (`web-application-type: none`); `vouchwire.delivery.worker.enabled=false` by default and fails fast without `B0_SECRET_ENCRYPTION_KEY`.
- **Data:** PostgreSQL is the system of record and work coordinator; Flyway (`V1`–`V14`) owns forward-only schema evolution (preserving the internal `nexora` PostgreSQL schema namespace and applied `V1`–`V9` checksums under `ADR-0008` Option A).
- **Web (`frontend/`):** React, strict TypeScript, Vite, three-theme design system (`Solar Ember` default, `Abyssal Aurora`, `Glacier`, `System` per `ADR-0014`), WCAG 2.2 AA checked, unprivileged nginx container with CSP headers and `/api/v1` reverse proxying.
- **Local environment:** Docker Compose (`compose.yaml`) orchestrates PostgreSQL, API, delivery worker (disabled by default), and frontend; `compose.local-dispatch.yaml` opts in to live outbound webhook dispatch; an isolated local showcase (`compose.demo.yaml`, `demo/`) provisions a synthetic _Meridian Commerce Sandbox_ and isolated TLS mock receiver.

Read the [architecture overview](docs/architecture/overview.md) and [accepted decisions](docs/architecture/adr/README.md) before changing boundaries.

## Quick start

Prerequisites: Docker with Compose v2. For host-based development, use Java 21, Maven 3.9+, and Node.js 22.12+.

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD in .env to a local-only value.
docker compose --env-file .env up --build -d
```

To enable real outbound webhook delivery in local Compose (explicit opt-in; safe default keeps `DELIVERY_WORKER_ENABLED=false`), set `B0_SECRET_ENCRYPTION_KEY` in `.env` (32-byte base64 key) and add `compose.local-dispatch.yaml`:

```bash
docker compose --env-file .env -f compose.yaml -f compose.local-dispatch.yaml up --build -d
```

The production frontend container serves the built SPA on <http://localhost:5173> with security headers and `/api/v1` proxying; the API also publishes directly on `${API_PORT}`. For the hot-reloading Vite dev server instead, add the `dev` profile: `docker compose --profile dev up --build -d` (dev server on port 5174).

Open http://localhost:5173. The API readiness probe is at http://localhost:8080/actuator/health/readiness.

```bash
docker compose down          # stop services; retain the database volume
docker compose down -v       # stop services AND permanently delete local data
```

See [Getting started](docs/development/getting-started.md) for host-based commands, configuration, tests, and troubleshooting.

## Verification

```bash
mvn -B -ntp -f backend/pom.xml clean verify
npm --prefix frontend ci
npm --prefix frontend run check
docker compose --env-file .env config --quiet
```

Executed evidence, including any failures and unresolved checks, is recorded in [Verification](docs/quality/verification.md). No result is inferred from configuration alone.

## Documentation

- [Documentation index](docs/README.md)
- [Approved requirements and traceability](docs/foundation/requirements.md)
- [Architecture and engineering invariants](docs/architecture/overview.md)
- [Architecture Decision Records](docs/architecture/adr/README.md)
- [Local development](docs/development/getting-started.md)
- [Isolated demo environment](docs/development/demo-guide.md)
- [GitHub repository rename checklist](docs/development/github-repository-rename-checklist.md)
- [Verification record](docs/quality/verification.md)

## License

Released under the [MIT License](LICENSE). Local builds and tests do not constitute a production deployment or go-live claim; open pre-production gates remain tracked in [Verification](docs/quality/verification.md).
