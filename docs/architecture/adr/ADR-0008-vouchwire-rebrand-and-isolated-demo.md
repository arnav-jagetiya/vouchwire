# ADR-0008: Vouchwire product rebrand, Option A database preservation, and isolated demo runtime

- **Status:** Accepted
- **Date:** 2026-12-14
- **Tier:** Tier 3 — Enterprise-Grade
- **Owner / Reviewers:** Primary Engineering Agent & Product Owner (approved 2026-12-14)
- **Supersedes / Updates:** Clarifies active product identifiers over [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md) and [ADR-0005](ADR-0005-httpOnly-cookie-server-side-sessions.md) without rewriting historical ADRs.

## Context

Following completion of the core reliable delivery engine (`B0.3`), secure outbound SSRF-pinned transport (`B0.4`), and Operations Console & Delivery Inspector (`B2`), public product naming was reviewed prior to external repository publication or demo distribution. Availability checks across `.com/.io/.dev/.app` domains, software registries (`github`, `npm`, `pypi`, `maven`), and public trademark indices (`USPTO`, `WIPO`, `EUIPO`, `TMView`) identified **no material collision** in webhook infrastructure or event-delivery software for **Vouchwire** ("Webhook Delivery & Event Reliability" — *"Every event accounted for. Every delivery understood."*). Note: availability checks are due diligence, not formal legal clearance.

At the same time, active internal databases already held forward-only Flyway migrations `V1`–`V9` tied to the `nexora` PostgreSQL schema (`spring.flyway.schemas: nexora`). Rewriting applied SQL migrations would break Flyway checksum verification and violate our forward-only database evolution policy ([ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md)). Additionally, demonstrating multi-persona workflows cleanly required an isolated deterministic demo stack that never injects demo credentials, demo classes, or SSRF/TLS bypasses into production artifacts.

## Decision

1. **Public brand and codebase identifier rebrand:**
   - Adopt **Vouchwire** as the public product name across all active documentation, UI chrome, favicon SVG mark, Maven group/artifact IDs (`dev.vouchwire:vouchwire-{backend,core,api,delivery-worker}`), Java packages (`dev.vouchwire.*`), Docker Compose project/image names (`vouchwire`), Spring configuration prefixes (`vouchwire.*`), session cookie (`vouchwire_session`), event header (`X-Vouchwire-Event-Type`), ingestion API key prefix (`vwk_live_`), storage keys (`vouchwire-{theme,palette,workspace}`), CSS utility classes (`vw-*`), and worker thread names (`vouchwire-delivery-*`).
2. **Database Option A (preserve `nexora` internal schema & `V1`–`V9` checksums):**
   - Keep PostgreSQL schema `nexora` and leave `V1`–`V9` untouched so existing databases upgrade seamlessly without checksum mismatches or destructive resets.
   - Add forward-only migration `V10__vouchwire_api_key_prefix.sql` widening `nexora.api_key(key_prefix)` check constraint `ck_api_key_prefix` to accept `^(vwk|nxk)_live_[0-9a-z]{8}$`.
3. **Pre-1.0 ingestion compatibility bridge:**
   - Newly minted API keys use `vwk_live_`, while `ApiKeyService.authenticate()` continues accepting existing `nxk_live_` digests during upgrade compatibility.
   - Outbound delivery (`OutboundHttpDeliveryExecutor`) emits `X-Vouchwire-Event-Type` exclusively. `IngestionController` prefers `X-Vouchwire-Event-Type` and falls back cleanly to `X-Nexora-Event-Type` if the primary header is absent.
4. **Physical isolation of the demo harness (`demo/` + `compose.demo.yaml`):**
   - Isolate demo seeding (`demo/seeder`), demo runtime adapters (`demo/runtime`), and mock HTTPS receiver (`demo/receiver`) outside `backend/` and `frontend/`. Production `backend/Dockerfile` (`api` and `delivery-worker`) and `backend/pom.xml` never depend on or package `demo/`.
   - `DemoEnvironmentGuard` refuses startup unless `VOUCHWIRE_DEMO_ENABLED=true`, explicit `DEMO_USER_PASSWORD` (`>= 12` chars, zero defaults) is configured, and PostgreSQL `current_database()` ends with `_demo`.
   - `compose.demo.yaml` runs on an `internal: true` Docker network (`demo-internal`) with startup-generated self-signed TLS certificates shared only for the single container alias `receiver.vouchwire.test`; every other hostname or IP literal enforces unmodified `DestinationUrlPolicy` + `IpAddressPolicy` + `BoundedNettyDnsResolver` SSRF validation.
5. **Historical accuracy preservation:**
   - Past commits (`a3ae0d2`, `991a87d`, `9871c11`) and historical ADRs (`ADR-0001`–`ADR-0007`) retain original `NEXORA` references where describing historical milestones.
   - GitHub repository rename (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`) is tracked via an explicit pre-publication checklist rather than executed mid-batch.

## Alternatives considered

1. **Database Schema Rename (`Option B`: migrate `ALTER SCHEMA nexora RENAME TO vouchwire` + rewrite SQL across migrations/queries):**
   - *Why rejected:* Introduces cross-version lock risk on active tables/functions (`assert_workspace_has_owner`, `reject_attempt_mutation`), breaks compatibility for historical SQL scripts referencing `nexora.*`, and adds unnecessary churn for internal schema names that users never see.
2. **Add a `demo` Spring profile directly inside `backend/api` & `backend/delivery-worker`:**
   - *Why rejected:* Ships demo classes and conditional URL/TLS overrides inside production JARs and Docker images, violating strict zero-bypass separation guarantees.

## Consequences

- **Positive:** Zero downtime / zero checksum breakage across `V1`–`V10`; clean external product identity (`Vouchwire` / `vouchwire`); verifiable zero-contamination separation between production images and demo tooling.
- **Negative / Trade-offs:** Internal PostgreSQL schema remains `nexora` alongside public `Vouchwire` branding; `IngestionController` and `ApiKeyService` maintain a small pre-1.0 dual-prefix/header compatibility path until a future major release.

## Evidence, provenance & revisit triggers

- Verified by `backend` `mvn verify` (`V1`–`V10` on clean Testcontainers Postgres), `demo/seeder` `DemoEnvironmentGuardTest` + `DemoSeederIntegrationIT`, production Docker JAR `unzip -l` separation audit, and multi-persona live `compose.demo.yaml` walkthrough.
- **Revisit triggers:**
  - Formal `v1.0` deprecation notice removes legacy `nxk_live_` / `X-Nexora-Event-Type` fallback after advance tenant warning.
  - Database schema normalization (`nexora` -> `vouchwire`) considered only during a major offline maintenance window or greenfield `v2` schema baseline.
