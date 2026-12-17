# Threat model and security boundaries

**Scope:** Local Development platform through `B0.1`–`B0.4` + `B1`–`B4` + Signal Loom II + Batch A/B/C (Tenant Integrity, Encryption Key Ring & Proxy/Session Security Hardening), with mandatory deployment gates before production go-live.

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

In **B0.4**, the application-layer controls of the SSRF gate are implemented in shared `vouchwire-core` (`nexora-core` prior to B3) and `delivery-worker`, with worker delivery still disabled by default (`vouchwire.delivery.worker.enabled=false`) and fail-fast on missing `B0_SECRET_ENCRYPTION_KEY`:

- **Implemented & tested in B0.4:**
  - `DestinationUrlPolicy` parses URLs strictly, enforces `https://` and port `443` only, rejects embedded credentials, fragments, backslashes, control characters, `.localhost`/`.local`/`.internal` labels, single-label hostnames, ambiguous numeric IPv4 forms, and IPv4-mapped `::ffff:` literals.
  - `IpAddressPolicy` parses static bundled IANA IPv4/IPv6 allocation and special-purpose CSV snapshots fail-closed: only `ALLOCATED`/`LEGACY` IPv4 `/8` blocks and `ALLOCATED` RIR IPv6 GUA prefixes inside `2000::/3` pass Stage 1 (excluding unallocated/reserved space and IANA-assigned non-RIR ranges `2001::/23` and `2002::/16`), then excludes non-globally-reachable special-purpose blocks (`10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `2001:db8::/32`, `fc00::/7`, `fe80::/10`, etc.) and documented non-webhook protocol/anycast sinks (`192.0.0.0/24`, `192.31.196.0/24`, `192.52.193.0/24`, `192.175.48.0/24`, `2620:4f:8000::/48`).
  - `NettyBoundedDnsResolver` performs fresh non-blocking NIO UDP+TCP DNS resolution (`NoopDnsCache`, `completeOncePreferredResolved(false)`), cancels cleanly on timeouts/shutdown without OS `getaddrinfo()` thread leakage, rejects the entire RRset on any blocked IP (`SSRF_BLOCKED` terminalising delivery and disabling endpoint with `SECURITY` inside fenced `DeliveryFinaliser`), and connects Apache HttpClient `5.5.1` to pinned verified IPs while preserving original hostname TLS SNI, X.509 SAN verification, `disableRedirectHandling()`, non-reusable sockets, `attemptTimeout`, and zero-body immediate response closure.
  - Covered by unit, DNS wire, and TLS socket integration tests using test-only DI fixtures (zero production SSRF/TLS bypass configuration exists).
- **Mandatory deployment gate (still unverified locally — required before production go-live):**
  - Network-level egress firewalling / VPC Security Groups / Kubernetes `NetworkPolicy` blocking RFC1918, CGNAT, loopback, link-local / cloud IMDS (`169.254.169.254`, `fd00:ec2::254`), and ULA ranges, permitting only TCP `443` outbound and PostgreSQL/DNS connectivity. No production readiness or go-live claim is made until deployment egress enforcement and hosted verification exist.

## Tenant-isolation gate

No tenant-owned resource may ship without:

- Server-derived tenant context after authentication and membership/permission verification.
- Tenant predicates in every authoritative query/mutation and tenant-aware uniqueness/foreign-key design.
- Consistent `403`/`404` behavior that does not disclose cross-tenant existence.
- Negative tests using two tenants for reads, mutations, retries, replay, background jobs, and identifier swaps.
- Background jobs carrying verified tenant scope rather than accepting arbitrary caller tenant IDs.

## Authentication and credential gate

Browser cookie sessions require `HttpOnly`, `Secure`, appropriate `SameSite`, expiration, revocation, CSRF/origin defenses, and explicit CORS allowlists. Machine credentials require independent issuance, scope, storage, expiry, and revocation. Passwords require adaptive hashing.

As of B2 (`NX-DEF-004` + [ADR-0005](../architecture/adr/ADR-0005-httpOnly-cookie-server-side-sessions.md)), B3 ([ADR-0008](../architecture/adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md)), and Batch C ([ADR-0010](../architecture/adr/ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md)), browser cookie sessions use opaque `SecureRandom` tokens stored only as SHA-256 digests in `nexora.user_session` (`vouchwire_session` cookie, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` enabled outside `local` profile), PostgreSQL `clock_timestamp()`-enforced idle + absolute expiry with 60s write throttling closing both `UPDATE` and no-update throttle races (`NX-DEF-003`), bounded concurrent sessions (`<= 10` per user evicting oldest + expired cleanup), hard-delete revocation on logout/membership removal, CSRF double-submit with explicit `Secure` customizer (`NX-DEF-007`), fail-closed `TrustedProxyFilter` (empty default CIDR & host allowlists, binary IPv4/IPv6 CIDR matching, right-to-left hop resolution, `400 INVALID_FORWARDED_HEADERS` on conflicts, full downstream header stripping), multi-version `EncryptionKeyRing` with bounded idempotent re-encryption, and BCrypt password hashing. Application-scoped machine credentials (`vwk_live_*` ingestion API keys, with pre-1.0 `nxk_live_*` auth compatibility per `V10`) enforce `application.enabled` freezes and are stored as keyed cryptographic digests with explicit rotation, revocation, and one-time reveal.

## Isolated demo environment security boundary (B3)

The optional `demo/` workspace (`compose.demo.yaml`, `demo/seeder`, `demo/runtime`, `demo/receiver`) runs **exclusively outside production artifacts** (`backend/Dockerfile` compiles only `core`, `api`, `delivery-worker` and leaves `demo/` excluded from `.jar` builds):

- **Environment & credential gating:** `DemoEnvironmentGuard` requires `VOUCHWIRE_DEMO_ENABLED=true`, explicit non-empty demo user passwords, and rejects any JDBC host/database not marked `vouchwire_demo` (`local`/`demo` Spring profile).
- **Network isolation:** `compose.demo.yaml` routes worker egress exclusively inside `demo-internal` (`internal: true`) to `demo-receiver`; `DemoWorkerConfiguration` pins only `receiver.vouchwire.test` while retaining full `DestinationUrlPolicy`, `IpAddressPolicy`, and `NettyBoundedDnsResolver` SSRF enforcement for every other host/IP (verified live by blocked `https://127.0.0.1/` reactivation returning `400 ENDPOINT_URL_BLOCKED`).
- **RBAC preservation:** Demo personas (`demo_owner`, `demo_maintainer`, `demo_viewer`, `isolated_owner`) use standard server-side session cookies, CSRF tokens, and RBAC checks without any demo auth bypass.

## Operations & recovery controls (B2)

- **Tenant-isolated read & recovery endpoints:** Every `/events`, `/deliveries`, `/secrets`, and `/audit-events` query and `/retry`, `/replay`, `/endpoints/{id}/deliveries/replay` mutation verifies workspace membership and derives tenant predicates server-side (`VIEWER` read-only; `MAINTAINER`/`OWNER` operational recovery; `OWNER` API keys).
- **Replay & endpoint safety invariants:** Replay preserves immutable `event.retry_horizon_at` (`409 RETRY_HORIZON_EXHAUSTED` after expiry), guarantees single-child lineage via atomic `ON CONFLICT`, bounds batch replay to `<= 50` under `SKIP LOCKED`, blocks retirement of the final active signing secret (`409 LAST_ACTIVE_SECRET`), and re-runs shared `BoundedNettyDnsResolver` + `DestinationUrlPolicy` SSRF validation before reactivating `SECURITY`-disabled endpoints.
- **Safe payload inspection:** Event/delivery detail views bound previews at `64 KiB`, validate UTF-8, render escaped text only (`prettyJson`, `binary`, `truncated`, `purged`), and never log payloads or expose secrets.

## Deployment and recovery limits

Forwarded headers are untrusted by default (`PROXY_TRUSTED_CIDRS=""`, `PROXY_ALLOWED_HOSTS=""`); production deployments behind TLS offload must explicitly configure only trusted proxy IP/CIDR boundaries and canonical `PROXY_ALLOWED_HOSTS` (see [key-rotation-runbook.md](../development/key-rotation-runbook.md)). Multi-replica rate limits and schedules require shared/edge coordination. No backup, restore, RTO, RPO, disaster-recovery, or production-scale claim is made; any later claim requires a clean restore, integrity checks, workload/volume context, and measured limitations.
