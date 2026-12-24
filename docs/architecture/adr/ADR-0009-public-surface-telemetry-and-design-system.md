# ADR-0009: Smart Public Entry, Strict Two-Layer Tokens, Telemetry & Endpoint Pinning Ping

- **Status:** Accepted *(UI shell navigation layout and token ground selection amended by [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md); telemetry, ping, and backend security provisions remain unchanged)*
- **Date:** 2026-12-14
- **Tier:** Tier 3 — Enterprise-Grade
- **Owner / Reviewer Status:** Product Owner approved (B4 scope); independent implementation review executed with B4 verification.

## Context

Following B3 (Vouchwire identity, UI refinement, and isolated demo), anonymous requests to `/` still bounced unauthenticated visitors straight to `/login`, leaving no public technical overview, client-side reliability walkthrough, or documentation hub. Furthermore, `tokens.css` carried legacy Spectral Fusion color aliases and a Layer 3 comment alongside the Playbook two-layer tokens, `application.yml` retained a convenience fallback for `B0_SECRET_ENCRYPTION_KEY`, workspace overviews lacked live 24h telemetry, endpoints could not be edited (`PATCH`) or manually health-pinged (`POST .../ping`) without writing delivery attempts, and CI omitted `class-audit.mjs` and `demo/seeder` verification.

## Decision

1. **Smart Root & Lazy Public/Console Splitting:** Anonymous `/` serves the public Vouchwire site (`LandingPage`), `/playground` offers an explicitly disclosed browser-only simulation workbench (`PlaygroundPage`), `/docs/*` renders a searchable 3-column guide hub (`DocsPage`), `/login` and `/register` remain independent entry points, and authenticated `/` redirects to `/console`. `AppShell` and all primary/secondary routes load lazily via `React.lazy`, preserving an initial JS payload well below `150 KB` gzip.
2. **Strict Playbook Two-Layer Design System & Primitives:** Remove all legacy color aliases (`--canvas`, `--surface`, `--line`, `--text`, `--violet`, `--teal`, `--amber`, `--blue`, `--danger`, `--success`, `--focus`) and Layer-3 headings from `tokens.css`, migrate all stylesheets (`global.css`, `auth.css`) to Playbook semantic tokens, uninstall unused `@fontsource-variable/manrope`, add `ConfirmDialog`, `AccessibleTabs`, `CodeFrame`, `StatusBadge`, `EmptyState`, and `LoadingSkeleton`, enforce WCAG 2.2 AA (`contrast-audit.mjs` + supplementary APCA report), and enforce CSS selector completeness (`class-audit.mjs` in CI).
3. **Backend Hardening, Telemetry & Ping (`V11`):**
   - Remove static `B0_SECRET_ENCRYPTION_KEY` defaults from base `application.yml` (fail fast when unset outside `local` profile or test post-processor).
   - Add `V11__telemetry_and_filter_indexes.sql` (`ix_delivery_workspace_status_created`, `ix_event_tenant_type_received`) powering `GET .../summary` for workspaces and applications plus event/delivery filter parity (`q`, `from`, `to`, `hasDeliveries`).
   - Add `PATCH .../endpoints/{id}` and synchronous SSRF-pinned HTTPS `POST .../endpoints/{id}/ping` (`EndpointPingService`) reusing shared `EndpointUrlPolicy` and `StandardWebhookSigner` without mutating worker delivery tables.
   - Standardize non-member `404 WORKSPACE_NOT_FOUND` across API-key/endpoint controllers, bound list endpoints (`LIMIT 100`, `?includeDeleted`), evict stale rate-limit windows in `IngestionService` prior to `touchLastUsed`, and enforce `DELETE` JSON caps in `RateLimitFilter`.

## Alternatives Considered

- **Option A — Keep `/` permanently gated behind `/login`:** Rejected because evaluators and integrators could not read signing specifications or preview Vouchwire behavior without creating credentials.
- **Option B — Execute live outbound probes through `delivery-worker` queues for `Test Ping`:** Rejected because ping diagnostics must return synchronous reachability feedback without consuming delivery attempt budgets or perturbing delivery metrics.

## Consequences

- **Positive:** Clear public onboarding, strictly two-layer CSS tokens with `0` undefined classes, fast initial JS bundle (`< 95 KB` gzip), synchronous SSRF-safe endpoint testing, complete workspace telemetry, and stronger fail-fast encryption posture.
- **Negative:** Requires keeping base `B0_SECRET_ENCRYPTION_KEY` explicitly supplied in non-local deployments; `B5` retains user self-service/session management and retention purge scheduling.

## Evidence & Revisit Triggers

- Reconciled via `V11` Testcontainers PostgreSQL migrations, API unit & integration suites (`EndpointPingServiceTest`, `EndpointIntegrationIT`, `OperationsIntegrationIT`, `RateLimitIntegrationIT`), Vitest, Vite bundle audit, WCAG 2.2 AA + APCA contrast checks, `class-audit.mjs`, and Playwright Chromium/WebKit E2E.
- Revisit triggers: distributed rate limiting across multiple API instances, external TLS reverse-proxy `XSRF-TOKEN` handling (`NX-DEF-007`), or production network egress rollout.
