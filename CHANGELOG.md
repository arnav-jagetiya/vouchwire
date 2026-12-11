# Changelog

All notable changes to NEXORA are recorded here. Unreleased work is not a release claim.

## [Unreleased]

### Added

- Batch 1 engineering foundation: Java 21 Spring Boot API and independently executable delivery-worker artifacts.
- Canonical correlated API errors, strict request-boundary handling, security headers, readiness/liveness probes, and PostgreSQL/Flyway integration tests.
- React/TypeScript/Vite application shell, Spectral Fusion design tokens, Light/Dark/System themes, responsive navigation, route announcements, and reduced-motion foundations.
- Docker Compose PostgreSQL, API, worker, and frontend development services with secret-safe local configuration.
- Backend/frontend quality checks and CI workflow configuration.
- Post-audit remediation (independent engineering audit of Batch 2): workspace-owner invariant enforced by a deferred constraint trigger (V3) and transactional lock-first role changes; configurable bcrypt strength with constant-time login handling against username enumeration; in-process sliding-window rate limiting (per-IP, per-account failed-login budget) and a JSON body-size cap; bounded, deterministic collection listings; production frontend container (multi-stage build served by unprivileged nginx with CSP security headers and an `/api/v1` reverse proxy) with the Vite dev server behind the Compose `dev` profile; CI browser-e2e now builds `dist/` with a preflight check.

### Not included

- Event ingestion, delivery attempts, retry/replay operations, tenant authentication, SSRF egress controls, production hardening, and production deployment.
