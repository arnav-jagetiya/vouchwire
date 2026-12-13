# NEXORA Requirements and Milestone Traceability

## 1. Project identity and tier

- **Project:** NEXORA — Flagship Project 02
- **Repository:** https://github.com/arnav-jagetiya/nexora.git
- **Current implemented stage:** B0.1–B0.4 + B1 + B2 (`v0.1.0` pre-release local/CI verified)
- **Environment target:** Local Development & CI verification; no production go-live claim without deployment egress controls and operational readiness gates
- **Selected tier:** **Tier 3 — Enterprise-Grade**
- **Risk justification:** NEXORA is a multi-tenant, security-sensitive webhook delivery and event operations platform with immutable evidence, outbound HTTPS dispatch, lease-based coordination, and recovery operations.
- **Lifecycle:** PLAN → BUILD → VERIFY → RELEASE & LEARN.

## 2. Problem, users, and outcome

**Problem:** Outbound webhook failures are often difficult to reconstruct, diagnose, and recover safely. Teams need trustworthy event and attempt evidence rather than opaque delivery state.

**Intended users:** Developers integrating webhook endpoints, support/engineering operators investigating failures, and administrators responsible for tenant-safe recovery policy.

**Desired outcome:** Users can know what happened, understand what went wrong, and recover with confidence. Batch 1 succeeds when the executable, data, design, security, and verification foundations exist without prematurely implementing delivery behavior.

## 3. Scope and exclusions

### Current delivered capabilities (`B0.1`–`B0.4`, `B1`, `B2`)

- **Core Platform & Security:** Cookie auth/sessions (`V2`, bounded `<= 10` active sessions per user), CSRF, RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), deferred owner trigger (`V3`), encrypted endpoint secrets, API keys (`V4`), SSRF/DNS policy in `nexora-core`.
- **Event Ingestion & Delivery Engine:** Idempotent `POST /api/v1/events`, fanout, lease claiming (`SKIP LOCKED`), claim-version fencing, append-only attempts (`ABANDONED`, `LATE_SEND`, `V7`), immutable `retry_horizon_at`, bounded Netty DNS + Apache HttpClient 5.5.1 Standard Webhooks dispatch (`V8`).
- **Event Operations Console & Delivery Inspector (`B2`):** Shared `BoundedNettyDnsResolver` in `nexora-core`, cursor-paginated operations APIs (`V9`), `64 KiB` safe payload preview, retry-now, single-lineage & bounded batch replay, signing-secret retirement, `SECURITY` reactivation revalidation, Application Console & flagship Delivery Inspector UI.

### Remaining exclusions / pre-deployment gates

Production network egress firewalling (`NetworkPolicy`/VPC), external TLS-proxy `XSRF-TOKEN` `Secure` customization (`NX-DEF-007`), throttled session-touch writes (`NX-DEF-003`), multi-replica rate-limit store, Redis/Kafka (not needed at current scale), backup/restore drills, and production go-live deployment.

## 4. Functional requirements and acceptance criteria

| ID | Requirement | Priority | Implemented status & verification |
| --- | --- | --- | --- |
| FR-1 | Executable backend foundation | Must | Delivered (`nexora-core`, `nexora-api`, `nexora-delivery-worker`); multi-module Maven & Docker builds verified. |
| FR-2 | Versioned, safe API foundation | Must | Delivered (`/api/v1`, canonical correlated errors, unknown-field rejection, rate/body caps). |
| FR-3 | Health and readiness | Must | Delivered (PostgreSQL-backed readiness + liveness, tested down/up). |
| FR-4 | Executable frontend foundation | Must | Delivered (strict TypeScript, Vite, centralized typed API client with `15 s` timeout and `ErrorBoundary`). |
| FR-5 | Aurora Instrument themes | Must | Delivered (Abyssal & Glacier Light/Dark, System default, `contrast-audit.mjs` + reduced motion). |
| FR-6 | PostgreSQL migration & integrity | Must | Delivered (`V1`–`V9` forward-only Flyway verified on fresh PostgreSQL 17 Testcontainers + Compose). |
| FR-7 | Tenant RBAC, endpoints, API keys & secrets | Must | Delivered (`CorePlatformIntegrationIT`, `ApiKeyIntegrationIT`, `EndpointIntegrationIT`, E2E lifecycle/RBAC). |
| FR-8 | Event ingestion, reliable delivery & SSRF transport | Must | Delivered (`IngestionIntegrationIT`, `DeliveryEngineIntegrationIT`, `DeliveryWorkerLifecycleIT`, `OutboundHttpDeliveryTransportIT`). |
| FR-9 | Operations Console, Delivery Inspector & Recovery | Must | Delivered (`OperationsIntegrationIT`, Vitest component suite, Playwright desktop/mobile E2E + axe scans). |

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
- **Spectral Fusion:** Abyssal Aurora atmospheric violet/teal depth, Prismatic Precision clear surfaces/type, and Kinetic Voltage restrained feedback. System theme defaults; all information remains understandable without color or motion.
- External research is proportionate to a major product foundation and uses the [External Resource Register](../../assets/external-resource-register.md).

## 7. Architecture outline

- **Conceptual:** Identity/access, event intake, endpoint policy, delivery orchestration, immutable attempt evidence, recovery operations, and operational query responsibilities.
- **Logical:** Transport DTOs → application use cases → domain invariants → persistence/integration adapters; centralized frontend API client and feature/shared UI boundaries.
- **Physical:** Maven API + worker artifacts, React SPA, PostgreSQL, Docker Compose, GitHub Actions; single-region topology when deployment is later authorized.
- **ADRs:** ADR-0001 through ADR-0007 govern module boundaries, PostgreSQL/Flyway, API error envelopes, theming, HttpOnly cookie sessions, SSRF/outbound dispatch, and B2 operations/shared DNS.

## 8. Risks and mitigations

| Risk | Likelihood / impact | Mitigation |
| --- | --- | --- |
| Tenant data exposure in later features | Medium / Critical | Server-derived tenant context, repository scoping, negative isolation tests, and no tenant-scoped endpoints in Batch 1. |
| SSRF through outbound endpoints | High / Critical | No outbound calls until URL/DNS/IP/redirect policy and egress controls are implemented and adversarially tested. |
| Duplicate or ambiguous recovery | High / High | Explicit at-least-once, retry, replay, immutable-history invariants; future final-state concurrency tests. |
| Secret leakage | Medium / Critical | Environment placeholders, ignored `.env`, sanitized structured logs, artifact scanning, and no client-private variables. |
| Accessibility regressions | Medium / High | Token contrast checks, axe, keyboard/focus tests, reduced motion, screen-reader and zoom smoke checks. |
| Dependency/supply-chain exposure | Medium / High | Locked dependencies, intentional base images, non-root containers, provenance/license register, and dependency audits. |
| Unverified local-to-production extrapolation | Medium / High | Label every result by context; no remote CI, deployment, scale, or recovery claims from local checks. |

## 9. Milestones and verification gates

| Milestone | Scope | Exit criteria |
| --- | --- | --- |
| B0.1–B0.4 + B1 | Foundation, ingestion, reliable engine, SSRF transport, Aurora Instrument shell | Verified and committed (`991a87d`). |
| B2 | Operations Console, Delivery Inspector, Recovery, shared DNS, deferred hardening | Verified locally across full backend (`core`, `api`, `delivery-worker`), frontend quality/contrast/bundle checks, desktop/mobile Playwright E2E + axe + zoom/responsive inspection, multi-module Docker builds, and reconciled docs/ADRs. |

## 10. Definition of current completion

- [x] Every in-scope acceptance criterion has executed local verification evidence after final edits.
- [x] Backend/frontend builds and tests, PostgreSQL/Flyway `V1`–`V9`, Compose, browser accessibility, and Docker builds are recorded accurately in [verification.md](../quality/verification.md).
- [x] Security, SSRF, tenant-isolation, replay-horizon, secret non-disclosure, and error boundaries are adversarially tested.
- [ ] Hosted CI run on B2 commit & external production deployment egress gates remain open (no deployment or production-readiness claim made).
