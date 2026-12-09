# Threat model and security boundaries

**Scope:** Batch 1 Local Development foundation, with mandatory constraints for later product batches.  
**Tier:** Tier 3. This document does not claim production readiness.

## Assets and trust boundaries

| Asset / boundary | Security concern | Required authority |
| --- | --- | --- |
| Tenant identity and membership | Cross-tenant disclosure or mutation | Authenticated server-side principal and membership/permission checks; never a request-body tenant ID alone |
| Event payload and attempt evidence | Sensitive payload exposure, tampering, loss of audit history | Strict DTOs, least-data responses, immutable persistence, sanitized logs |
| Delivery/retry/replay operations | Duplicate delivery, ambiguous recovery, unauthorized actions | Authorized application operations, idempotency, distinct retry/replay semantics, final-state tests |
| Customer endpoint URLs and DNS | SSRF into loopback, link-local, private networks, metadata services, or redirect pivots | Dedicated outbound policy plus network egress controls before any HTTP call |
| Browser sessions vs. machine credentials | Credential confusion, CSRF, token replay | Separate credential types, storage, lifetimes, authorization, and revocation |
| Database credentials and signing secrets | Source/log/client-bundle leakage | Runtime secret injection, `.env` exclusion, least privilege, sanitized diagnostics |
| API ingress and reverse proxy | Spoofed client IP/protocol, oversized bodies, security-header bypass | Bounded requests, explicit proxy allowlists in deployment, secure headers, topology-aware rate limits |

## Batch 1 implemented-boundary requirements

The foundation is required to establish:

1. Required environment configuration with non-secret fail-fast errors and bounded database timeouts.
2. Strict unknown-field rejection and size/range validation on transport DTOs; persistence entities never bind to requests.
3. Central safe errors with validated/generated correlation IDs and no internal stack, SQL, filesystem, or secret details.
4. Structured request logs with route (without query string), outcome, latency, and correlation ID; no raw bodies, Authorization headers, or cookies.
5. Baseline `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, and frame protection on API responses; HSTS only in actual HTTPS production.
6. Request-size configuration, non-root containers, secret-free examples, dependency lock/audit checks, and no forwarded-header trust configuration.
7. Health readiness that reflects PostgreSQL rather than returning a fake healthy fallback.

The verification report must distinguish implemented/tested controls from these requirements wherever a gap remains.

## SSRF gate for every later outbound implementation

Outbound delivery MUST remain disabled until all of the following are implemented and tested together:

- Parse with a real URL parser; permit only approved HTTP(S) schemes and explicit ports; reject embedded userinfo and malformed/hostile forms.
- Normalize and validate host/IP literals; deny loopback, private, link-local, multicast, unspecified, reserved, and metadata-service ranges for IPv4 and IPv6.
- Resolve DNS safely and validate every returned address; prevent DNS rebinding by connecting to a validated address while preserving the intended Host/TLS identity.
- Bound redirects and revalidate every redirect target through the same policy; do not forward credentials across origins.
- Apply connect/read/write timeouts, response-size limits, bounded concurrency, and safe redirect/TLS behavior.
- Enforce network-level egress policy as defense in depth; application checks alone are not the complete boundary.
- Test alternate IP notation, IPv6, redirects, DNS changes, userinfo, malformed URLs, and blocked-address cases without logging secrets.

## Tenant-isolation gate

No tenant-owned resource may ship without:

- Server-derived tenant context after authentication and membership/permission verification.
- Tenant predicates in every authoritative query/mutation and tenant-aware uniqueness/foreign-key design.
- Consistent `403`/`404` behavior that does not disclose cross-tenant existence.
- Negative tests using two tenants for reads, mutations, retries, replay, background jobs, and identifier swaps.
- Background jobs carrying verified tenant scope rather than accepting arbitrary caller tenant IDs.

## Authentication and credential gate

Browser cookie sessions require `HttpOnly`, `Secure`, appropriate `SameSite`, expiration, revocation, CSRF/origin defenses, and explicit CORS allowlists. Machine credentials require independent issuance, scope, storage, expiry, and revocation. Passwords require adaptive hashing.

As of Batch 2 the browser-session half of this gate is implemented per [ADR-0005](../architecture/adr/ADR-0005-httpOnly-cookie-server-side-sessions.md): opaque `SecureRandom` tokens stored only as SHA-256 digests in `nexora.user_session`; `nexora_session` cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` (default true, relaxed only by the `local` profile); sliding idle plus absolute expiry checked per request; hard-delete revocation on logout and membership/user removal; CSRF double-submit (`XSRF-TOKEN` cookie echoed in `X-XSRF-TOKEN`) enforced on every mutation including public register/login; BCrypt password hashing. The API is same-origin behind the Vite/nginx proxy, so no cross-origin allowlist is configured yet; one exists only when a separate frontend origin is deployed.

Machine credentials remain **unimplemented and deferred to a later batch**: they MUST be an independent credential type (separate issuance, scope, storage, expiry, and revocation) and MUST NOT reuse the browser session cookie or `user_session` table. This document therefore still records them as an open gate, not a satisfied control.

## Deployment and recovery limits

Forwarded headers are untrusted by default. A later deployment must identify trusted proxies by explicit configuration and test spoofed headers. Multi-replica rate limits and schedules require shared/edge coordination. No backup, restore, RTO, RPO, disaster-recovery, or production-scale claim is made; any later claim requires a clean restore, integrity checks, workload/volume context, and measured limitations.
