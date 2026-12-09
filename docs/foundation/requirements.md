# NEXORA project initialization and Batch 1 requirements

## 1. Project identity and tier

- **Project:** NEXORA — Flagship Project 02
- **Repository:** https://github.com/arnav-jagetiya/nexora.git
- **Target milestone:** v0.1.0 / BUILD Batch 1, currently unreleased
- **Environment target:** Local Development only; no deployment or production-readiness claim
- **Selected tier:** **Tier 3 — Enterprise-Grade**
- **Risk justification:** NEXORA is designed as a multi-tenant, security-sensitive event operations system with immutable evidence, outbound network access, delivery coordination, and recovery operations. Those risks require Tier 3 controls even though Batch 1 is a foundation and the UI is portfolio-grade.
- **Lifecycle:** PLAN → BUILD → VERIFY → RELEASE & LEARN. Batch 1 authorization excludes the release/publication actions.

## 2. Problem, users, and outcome

**Problem:** Outbound webhook failures are often difficult to reconstruct, diagnose, and recover safely. Teams need trustworthy event and attempt evidence rather than opaque delivery state.

**Intended users:** Developers integrating webhook endpoints, support/engineering operators investigating failures, and administrators responsible for tenant-safe recovery policy.

**Desired outcome:** Users can know what happened, understand what went wrong, and recover with confidence. Batch 1 succeeds when the executable, data, design, security, and verification foundations exist without prematurely implementing delivery behavior.

## 3. Scope and exclusions

### In scope

- Canonical repository/governance structure, onboarding, requirements, three-level architecture, ADRs, and living registers.
- Java 21/Spring Boot/Maven API and independently executable delivery-worker shells.
- Strict DTO validation, canonical error envelopes, correlation, structured logs, baseline security headers, and health/readiness.
- React/TypeScript/Vite, routing, shared responsive shell, Spectral Fusion tokens, Light/Dark/System themes, and accessibility foundations.
- PostgreSQL, Flyway, environment contracts, Docker Compose, and documented startup/shutdown.
- Unit, integration, contract, component, accessibility, build, formatting, dependency, CI, and local runtime verification.

### Explicit exclusions

Event ingestion, endpoint management, outbound HTTP, delivery claiming, retries, replay, tenant/auth CRUD, browser sessions, machine credentials, full Delivery Inspector, Redis, Kafka, microservices, deployment, backup/restore claims, and production performance claims.

## 4. Functional requirements and acceptance criteria

| ID | Requirement | Priority | Observable acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Executable backend foundation | Must | Maven builds API and worker artifacts on Java 21; API starts and worker remains independently executable without implementing delivery. |
| FR-2 | Versioned, safe API foundation | Must | Product routes are reserved under `/api/v1`; malformed/invalid/unknown requests return the documented error envelope with correlation ID and no stack details. |
| FR-3 | Health and readiness | Must | Liveness reports process state; readiness includes real PostgreSQL; failed dependency readiness is not presented as healthy. |
| FR-4 | Executable frontend foundation | Must | Strict TypeScript, routing, shared layout, production build, and centralized typed API client succeed. |
| FR-5 | Spectral Fusion themes | Must | System is default, explicit Light/Dark persists, OS changes apply in System mode, semantic tokens drive both themes, and reduced motion is honored. |
| FR-6 | PostgreSQL migration baseline | Must | PostgreSQL starts and Flyway applies the versioned baseline successfully in integration and Compose environments. |
| FR-7 | Local environment | Must | Compose starts web, API, worker, and database with secret-safe environment interpolation; startup/shutdown instructions match actual behavior. |
| FR-8 | Quality automation | Must | Backend and frontend checks execute locally and through syntactically validated CI configuration; failures remain visible. |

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
- **ADRs:** ADR-0001 through ADR-0004 govern process topology, data/migrations, API contracts, and theming.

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
| Batch 1 | Engineering foundation | Canonical planning reconciled; builds/tests pass; PostgreSQL/Flyway/Compose run; browser/a11y/security evidence recorded; docs and full working-tree diff reviewed. |
| Later approved batches | Product workflows | Separate approval plus tenant, concurrency, SSRF, auth, E2E, resilience, recovery, and deployment-specific Tier 3 gates. |

## 10. Definition of Batch 1 completion

- [ ] Every in-scope acceptance criterion has executed evidence after final edits.
- [ ] Backend/frontend builds and tests, PostgreSQL/Flyway, Compose, browser accessibility, and CI static checks are recorded with exact commands and counts.
- [ ] Security, DTO, validation, correlation, and error boundaries are reviewed and tested on implemented surfaces.
- [ ] External resources have exact provenance/license and live integration status.
- [ ] README, CHANGELOG, VERSION, ADRs, registers, and verification report match the actual working tree.
- [ ] Full diff/status review finds no secrets, artifacts, placeholders, accidental deletions, or unauthorized Git operations.
- [ ] Deferred Tier 3 product controls and all unverified areas are explicit.
