# NEXORA

**Know what happened. Understand what went wrong. Recover with confidence.**

NEXORA is an outbound-first Webhook Reliability & Event Operations Platform. This repository currently contains **BUILD Batch 1: Engineering Foundation**: the executable application shells, database migration baseline, Spectral Fusion design system, local development environment, and quality automation. It does not yet implement event ingestion or delivery.

## Architecture

- **API:** Java 21, Spring Boot, Maven; modular monolith with versioned REST contracts under `/api/v1`.
- **Delivery worker:** independently executable Java process; no delivery engine is implemented in this batch.
- **Data:** PostgreSQL is the system of record and intended initial work coordinator; Flyway owns forward-only migrations.
- **Web:** React, strict TypeScript, Vite, responsive Spectral Fusion tokens, Light/Dark/System themes; production container is an unprivileged nginx runtime with security headers and API proxying.
- **Local environment:** Docker Compose orchestrates PostgreSQL, API, worker, and Vite.

Read the [architecture overview](docs/architecture/overview.md) and [accepted decisions](docs/architecture/adr/README.md) before changing boundaries.

## Quick start

Prerequisites: Docker with Compose v2. For host-based development, use Java 21, Maven 3.9+, and Node.js 22.12+.

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD in .env to a local-only value.
docker compose --env-file .env up --build -d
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
- [Verification record](docs/quality/verification.md)

## Git approval boundary

Batch 1 authorization covers local files, dependency installation, builds, tests, and local services only. Commits, pushes, pull requests, merges, tags, releases, deployments, and repository settings changes require separate Product Owner approval.
