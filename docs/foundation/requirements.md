# Vouchwire Requirements and Milestone Traceability

## 1. Project identity and tier

- **Project:** Vouchwire (formerly NEXORA prior to B3; Flagship Project 02)
- **Repository:** https://github.com/arnav-jagetiya/vouchwire.git (renamed from `arnav-jagetiya/nexora`; checklist in [github-repository-rename-checklist.md](../development/github-repository-rename-checklist.md))
- **Current implemented stage:** B0.1–B0.4 + B1–B4 + Signal Loom II + Batch A/B/C + Reset 06 M1–M5 + M7.1 (`v0.1.0` pre-release local verified; never production-deployed)
- **Environment target:** Local Development & CI verification; no production go-live claim without deployment egress controls and operational readiness gates
- **Selected tier:** **Tier 3 — Enterprise-Grade**
- **Risk justification:** Vouchwire is a multi-tenant, security-sensitive webhook delivery and event operations platform with immutable evidence, outbound HTTPS dispatch, lease-based coordination, and recovery operations.
- **Lifecycle:** PLAN → BUILD → VERIFY → RELEASE & LEARN.

## 2. Problem, users, and outcome

**Problem:** Outbound webhook failures are often difficult to reconstruct, diagnose, and recover safely. Teams need trustworthy event and attempt evidence rather than opaque delivery state.

**Intended users:** Developers integrating webhook endpoints, support/engineering operators investigating failures, and administrators responsible for tenant-safe recovery policy.

**Desired outcome:** Users can know what happened, understand what went wrong, and recover with confidence. Batch 1 succeeds when the executable, data, design, security, and verification foundations exist without prematurely implementing delivery behavior.

## 3. Scope and exclusions

### Current delivered capabilities (`B0.1`–`B0.4`, `B1`–`B4`, `Batch A`–`Batch C`, `M1`–`M5`, `M7.1`)

- **Core Platform & Security:** Cookie auth/sessions (`V2`, bounded `<= 10` active sessions per user, throttled `last_seen_at` writes `NX-DEF-003`), CSRF + `TrustedProxyFilter` (`NX-DEF-007`), RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), deferred owner trigger (`V3`), multi-version `EncryptionKeyRing` (`V12`) with bounded idempotent re-encryption (`DISABLED`/`DRY_RUN`/`EXECUTE`), API keys (`V4`, `V10` `vwk_live_*`), SSRF/DNS policy in `vouchwire-core`.
- **Event Ingestion & Delivery Engine:** Idempotent `POST /api/v1/events`, fanout with `'*'` wildcard subscription filters (`V13`), `application.enabled` freeze & `ENDPOINT_DELETED` cleanup, lease claiming (`SKIP LOCKED`), claim-version fencing, append-only attempts (`ABANDONED`, `LATE_SEND`, `V7`), immutable `retry_horizon_at`, bounded Netty DNS + Apache HttpClient 5.5.1 Standard Webhooks dispatch (`V8`). Delivery is explicitly at-least-once.
- **Event Operations Console & Delivery Inspector (`B2`):** Shared `BoundedNettyDnsResolver` in `vouchwire-core`, cursor-paginated operations APIs (`V9`), `64 KiB` safe payload preview, retry-now, single-lineage & bounded batch replay, signing-secret retirement, `SECURITY` reactivation revalidation, Application Console & flagship Delivery Inspector UI.
- **Vouchwire Rebrand, UI Polish & Isolated Demo (`B3`):** `dev.vouchwire.*` packages & `vouchwire-*` artifacts, `Option A` schema compatibility (`V10`), frontend visual audit fixes + Axe scroll-region polish, and guarded synthetic _Meridian Commerce Sandbox_ (`demo/`).
- **Public Experience, Evidence Centre & Reset 06 Design System (`B4`, `Batch B`, `M1`–`M5`, `M7.1`):** `V11` telemetry/filter indexes, workspace & application 24h summaries, endpoint `PATCH` & SSRF-pinned synchronous `POST .../ping`, smart `/` public landing + `/playground` browser simulation + searchable `/docs` hub + build-time fail-closed `/evidence` Engineering Evidence Centre + `/console` Overview & Events Browser, unified Reset 06 design system (`Charcoal Slate` & `Warm Alabaster`, `Space Grotesk` / `Newsreader` / `IBM Plex Mono`, extending `ADR-0012`), and M7.1 key-ring/CI remediation.

### Remaining exclusions / pre-deployment gates

Production network egress firewalling (`GATE-EGRESS-FW`), production TLS/trusted-proxy ingress deployment config (`GATE-PROD-DEPLOY-TLS`), multi-replica distributed rate-limit store (`GATE-DISTRIBUTED-LIMITS`), scheduled payload retention purge (`GATE-PAYLOAD-RETENTION`), metrics/worker-lag alerting (`GATE-OBS-ALERTING`), backup/restore RTO/RPO drills (`GATE-BACKUP-DRILL`), account self-service (`GATE-ACCOUNT-SELF-SERVICE`), manual desktop screen-reader/200%-zoom verification (`GATE-MANUAL-AT` / `M6-GAP-06`), Redis/Kafka (not needed at current scale), and production go-live deployment.

## 4. Functional requirements and acceptance criteria

| ID    | Requirement                                                        | Priority | Implemented status & verification                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-1  | Executable backend foundation                                      | Must     | Delivered (`vouchwire-core`, `vouchwire-api`, `vouchwire-delivery-worker`); multi-module Maven & Docker builds verified.                                                                             |
| FR-2  | Versioned, safe API foundation                                     | Must     | Delivered (`/api/v1`, canonical correlated errors, unknown-field rejection, rate/body caps).                                                                                                         |
| FR-3  | Health and readiness                                               | Must     | Delivered (PostgreSQL-backed readiness + liveness, tested down/up).                                                                                                                                  |
| FR-4  | Executable frontend foundation                                     | Must     | Delivered (strict TypeScript, Vite, centralized typed API client with `15 s` timeout and `ErrorBoundary`).                                                                                           |
| FR-5  | Reset 06 themes (Charcoal Slate & Warm Alabaster)                  | Must     | Delivered (Charcoal Slate Dark & Warm Alabaster Light, System default, `contrast-audit.mjs` + `class-audit.mjs` + reduced motion).                                                                   |
| FR-6  | PostgreSQL migration & integrity                                   | Must     | Delivered (`V1`–`V13` forward-only Flyway verified on fresh PostgreSQL 17 Testcontainers + Compose).                                                                                                 |
| FR-7  | Tenant RBAC, endpoints, API keys & secrets                         | Must     | Delivered (`CorePlatformIntegrationIT`, `ApiKeyIntegrationIT`, `EndpointIntegrationIT`, E2E lifecycle/RBAC).                                                                                         |
| FR-8  | Event ingestion, reliable delivery & SSRF transport                | Must     | Delivered (`IngestionIntegrationIT`, `DeliveryEngineIntegrationIT`, `DeliveryWorkerLifecycleIT`, `OutboundHttpDeliveryTransportIT`).                                                                 |
| FR-9  | Operations Console, Delivery Inspector & Recovery                  | Must     | Delivered (`OperationsIntegrationIT`, Vitest component suite, Playwright desktop/mobile E2E + axe scans).                                                                                            |
| FR-10 | Vouchwire identity, UI refinement & isolated demo                  | Must     | Delivered (`DemoEnvironmentGuardTest`, `DemoSeederIntegrationIT`, live isolated Compose walkthrough across 3 personas + isolation check, Playwright responsive/accessibility verification).          |
| FR-11 | Public site, client simulator, docs hub, telemetry & endpoint ping | Must     | Delivered (`EndpointPingServiceTest`, `EndpointIntegrationIT`, `OperationsIntegrationIT`, Vitest UI & public tests, strict `<= 150 KB` initial gzip, Playwright public/docs/playground/console E2E). |

## 5. Non-functional requirements

- **Security and isolation:** Deny-by-default future domain boundaries; verified tenant context at every authoritative query; separate browser/machine credentials; strict DTO allowlisting; no secret logging; bounded configuration; baseline CSP/security headers; forwarded headers untrusted by default; SSRF controls before any outbound call.
- **Data integrity and concurrency:** PostgreSQL constraints and atomic transactions must protect future domain invariants. Delivery is at-least-once, retry continues a delivery, replay creates new records, and event/attempt evidence is immutable.
- **Accessibility:** WCAG 2.2 AA target; normal-text contrast ≥4.5:1 and meaningful UI/focus contrast ≥3:1 in both themes; semantic landmarks; keyboard operation; focus containment/restoration for overlays; reduced motion; 200% zoom and screen-reader smoke checks.
- **Performance:** Adopt the contextual budgets in [Performance budgets](../quality/performance-budget.md). They are targets to measure, not fabricated results.
- **Reliability:** Bounded database connection/read timeouts, safe `4xx`/`5xx` translation, request correlation, no silent fallback health, and honest degraded UI states. No backup/restore or RTO/RPO capability is claimed in Batch 1.
- **Observability and maintainability:** Structured logs with timestamp, level, correlation ID, route, outcome, and latency; no query strings, credentials, raw bodies, or sensitive payloads. Clear conceptual/logical/physical boundaries and deterministic builds.
- **Verification:** Tier 3 checks apply to actual implemented surfaces. Features not yet implemented are explicitly unverified/deferred rather than falsely marked passing.

## 6. Assumptions, constraints, and visual direction

- Approved Foundation v1.0 and technology choices are settled; only Docker-based Local Development is authorized in this batch.
- PostgreSQL is the sole system of record and initial coordinator. No additional infrastructure is introduced without measured need.
- No real credentials, telemetry, customer evidence, or production data are used.
- **Reset 06 Design System (`Charcoal Slate` & `Warm Alabaster`):** Building on `ADR-0012`, Reset 06 (`M1`–`M5`) establishes `Charcoal Slate` (Dark) and `Warm Alabaster` (Light) under System default, pairing `Space Grotesk`, `Newsreader`, and `IBM Plex Mono` across Layer 1 primitives and Layer 2 semantic tokens. All information remains understandable without color or motion.
- External research is proportionate to a major product foundation and uses the [External Resource Register](../../assets/external-resource-register.md).

## 7. Architecture outline

- **Conceptual:** Identity/access, event intake, endpoint policy, delivery orchestration, immutable attempt evidence, recovery operations, and operational query responsibilities.
- **Logical:** Transport DTOs → application use cases → domain invariants → persistence/integration adapters; centralized frontend API client and feature/shared UI boundaries.
- **Physical:** Maven API + worker artifacts, React SPA, PostgreSQL, Docker Compose, GitHub Actions; single-region topology when deployment is later authorized.
- **ADRs:** ADR-0001 through ADR-0012 govern module boundaries, PostgreSQL/Flyway, API error envelopes, theming (`ADR-0004` superseded by `ADR-0011`, `ADR-0011` superseded by `ADR-0012`), HttpOnly cookie sessions, SSRF/outbound dispatch, B2 operations/shared DNS, B3 Vouchwire rebrand + isolated demo, B4 smart public entry + strict two-layer tokens + telemetry/ping, and Batch C tenant lifecycle (`V13`), key ring (`V12`), session throttling, and trusted proxy/CSRF hardening.

## 8. Risks and mitigations

| Risk                                         | Likelihood / impact | Mitigation                                                                                                               |
| -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Tenant data exposure in later features       | Medium / Critical   | Server-derived tenant context, repository scoping, negative isolation tests, and no tenant-scoped endpoints in Batch 1.  |
| SSRF through outbound endpoints              | High / Critical     | No outbound calls until URL/DNS/IP/redirect policy and egress controls are implemented and adversarially tested.         |
| Duplicate or ambiguous recovery              | High / High         | Explicit at-least-once, retry, replay, immutable-history invariants; future final-state concurrency tests.               |
| Secret leakage                               | Medium / Critical   | Environment placeholders, ignored `.env`, sanitized structured logs, artifact scanning, and no client-private variables. |
| Accessibility regressions                    | Medium / High       | Token contrast checks, axe, keyboard/focus tests, reduced motion, screen-reader and zoom smoke checks.                   |
| Dependency/supply-chain exposure             | Medium / High       | Locked dependencies, intentional base images, non-root containers, provenance/license register, and dependency audits.   |
| Unverified local-to-production extrapolation | Medium / High       | Label every result by context; no remote CI, deployment, scale, or recovery claims from local checks.                    |

## 9. Milestones and verification gates

| Milestone      | Scope                                                                                                                          | Exit criteria                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B0.1–B0.4 + B1 | Foundation, ingestion, reliable engine, SSRF transport, Aurora Instrument shell                                                | Verified and committed (`991a87d`).                                                                                                                                                                 |
| B2             | Operations Console, Delivery Inspector, Recovery, shared DNS, deferred hardening                                               | Verified and committed (`a3ae0d2`).                                                                                                                                                                 |
| B3             | Vouchwire product rebrand (`ADR-0008`, `V10`), 8 frontend visual audit refinements, isolated synthetic demo & live walkthrough | Verified locally across full backend (`core`, `api`, `delivery-worker`), isolated demo seeder/IT, frontend check/contrast/axe, Playwright E2E + multi-persona walkthrough, Docker builds, and docs. |

| B4 | Public Experience, Telemetry & Strict Design System (`V11`, `ADR-0009`) | Verified and committed (`f199d630`). |
| Batch A | Endpoint secret rotation correctness (`V12`) & public identity cleanup | Verified and committed (`1b514895`). |
| Batch B | Engineering Evidence Centre (`/evidence`) & Demo Onboarding | Verified and committed (`d86e79e3`). |
| Batch C | Tenant lifecycle (`V13`), `EncryptionKeyRing`, `SessionService` throttle, `TrustedProxyFilter` (`ADR-0010`) | Verified and committed (`95facd9d`; hosted CI Run `#14` passed). |
| M1–M5 | Reset 06 Design System & Application-Wide Alignment (`Charcoal Slate` & `Warm Alabaster`) | Verified locally in current working tree (`main` atop `7c53bfd1`). |
| M7.1 | Key-ring re-encryption, targeted CI & visual/E2E remediation | Verified locally in current working tree (`main` atop `7c53bfd1`). |

## 10. Definition of current completion

- [x] Every in-scope acceptance criterion has executed local verification evidence after final edits.
- [x] Backend/frontend builds and tests, PostgreSQL/Flyway `V1`–`V13`, Compose, browser accessibility, isolated demo isolation, and Docker builds are recorded accurately in [verification.md](../quality/verification.md).
- [x] Security, SSRF, tenant-isolation, replay-horizon, secret non-disclosure, and error boundaries are adversarially tested.
- [x] Hosted GitHub Actions CI Run `#14` passed on the published Batch C commit (`95facd9d`).
- [ ] Hosted CI run on post-Batch-C working-tree changes (`M1`–`M7.2`), manual desktop 200% browser zoom and native NVDA/Narrator walkthrough (`GATE-MANUAL-AT` / `M6-GAP-06`), GitHub repository rename (post-approval checklist), and external production deployment gates (`GATE-EGRESS-FW`, `GATE-PROD-DEPLOY-TLS`, etc.) remain open (no deployment or production-readiness claim made).
