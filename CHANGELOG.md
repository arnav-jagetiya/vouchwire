# Changelog

All notable changes to Vouchwire (formerly NEXORA prior to B3) are recorded here. Unreleased work is not a release claim.

## [Unreleased]

### Added

- Initial engineering foundation: Java 21 Spring Boot API and independently executable delivery-worker artifacts.
- Canonical correlated API errors, strict request-boundary handling, security headers, readiness/liveness probes, and PostgreSQL/Flyway integration tests.
- React/TypeScript/Vite application shell, Spectral Fusion / Aurora Instrument design tokens, Light/Dark/System themes, responsive navigation, route announcements, and reduced-motion foundations.
- Docker Compose PostgreSQL, API, worker, and frontend development services with secret-safe local configuration.
- Backend/frontend quality checks and CI workflow configuration.
- Post-audit remediation: workspace-owner invariant enforced by deferred constraint trigger (`V3`), transactional lock-first role changes, constant-time login handling, sliding-window rate limiting + JSON payload cap, unprivileged nginx frontend container.
- B0.1–B0.2 foundation & ingestion (`V4`–`V6`): HttpOnly cookie sessions, API keys (`nxk_live_`), encrypted HTTPS endpoints, Standard Webhooks signing secrets, idempotent ingestion (`POST /api/v1/events`), and transactional delivery fanout.
- B0.3 reliable delivery engine (`V7`): atomic `SKIP LOCKED` lease claiming, claim-version fencing, lease reaper (`ABANDONED` + `LATE_SEND` coexistence), immutable `event.retry_horizon_at` enforcement, graceful worker shutdown, and safe default `enabled=false`.
- B0.4 secure outbound transport (`V8`, `ADR-0006`): shared `nexora-core` (renamed `vouchwire-core` in B3), IANA allocation/special-purpose fail-closed SSRF policy, Netty async DNS pinning, Apache HttpClient 5.5.1 dispatch, `Content-Type` preservation, `32 KB` / `256 KB` payload limits, and fenced `HTTP_410` / `SECURITY` endpoint disabling.
- B2 Event Operations Console & Delivery Inspector (`V9`, `ADR-0007`): shared `BoundedNettyDnsResolver` in core, keyset-paginated events/deliveries/audits, `64 KiB` safe payload preview, single-lineage (`D0 -> D1 -> D2`) & bounded batch replay, signing-secret retirement with last-active guard, `SECURITY` endpoint revalidation on reactivation, deferred hardening (`NX-DEF-001, 002, 004, 005, 006, 009, 011`), flagship Delivery Inspector UI + SVG lineage graph, and full Application Console UI.
- B3 Vouchwire Rebrand, Visual Refinement & Isolated Demo (`V10`, `ADR-0008`): public rebrand to **Vouchwire** (`Every event accounted for. Every delivery understood.`), `dev.vouchwire.*` packages & `vouchwire-*` artifacts, `V10` Option A prefix widening (`vwk_live_` alongside `nxk_live_`) preserving `nexora` PostgreSQL schema and `V1`–`V9` checksums, all 8 visual audit fixes + Axe scroll-region fix, and an isolated local demonstration environment (`demo/` with *Meridian Commerce Sandbox* and isolated TLS mock receiver).
- B4 Public Experience, Design System & Product Completeness (`V11`, `ADR-0009`): non-deterministic `OutboundHttpDeliveryTransportIT` HTTP 410 race fix; fail-fast `B0_SECRET_ENCRYPTION_KEY` base default removal; `V11` telemetry indexes; workspace & application 24h summary APIs; event/delivery filter parity; endpoint `PATCH` editing + SSRF-pinned HTTPS `POST .../ping`; non-member `404` & `DELETE` rate-limit parity; strict two-layer semantic token migration (removing Manrope & legacy aliases); smart `/` public website + client-side simulator `/playground` + searchable `/docs` hub + `/console` Overview telemetry + Application Events Browser.
- Signal Loom & Signal Loom II visual system: 24-hour UTC delivery bucket telemetry (`hourlyBuckets24h`), exact seeded attempt chronology alignment, optical prism hero identity, Open Architectural Canvas public & operational surfaces, Execution Waterfall & interactive Replay Lineage workbench, and responsive mobile disclosure navigation.
- Batch A hardening (`V12`): separated AES `encryption_key_version` from per-endpoint monotonic `key_version` across `EndpointService`, `EndpointPingService`, `OutboundHttpDeliveryExecutor`, and `DemoSeederService` (preserving historical rows and overlap signing semantics), plus public identity and documentation cleanup.

### Not included

- Production network egress firewalling (`NetworkPolicy`/VPC), distributed multi-replica rate limiting, TLS-offload `XSRF-TOKEN` customizer (`NX-DEF-007`), throttled session-touch optimization (`NX-DEF-003`), backup/restore drills, and production go-live deployment.
