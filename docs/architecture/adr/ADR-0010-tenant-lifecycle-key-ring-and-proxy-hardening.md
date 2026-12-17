# ADR-0010: Tenant lifecycle enforcement, encryption key ring, session throttling, and proxy security hardening

- **ADR ID:** ADR-0010
- **Date:** 2026-12-17
- **Status:** Accepted
- **Project Tier:** Tier 3 — Enterprise-Grade
- **Decision Owner / Reviewer Status:** Product Owner approved (Batch C full architecture refinement and BUILD authorization C.1–C.5); verification recorded in [verification.md](../../quality/verification.md).
- **Extends:** [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md), [ADR-0003](ADR-0003-versioned-api-and-error-envelope.md), [ADR-0005](ADR-0005-httpOnly-cookie-server-side-sessions.md), [ADR-0006](ADR-0006-outbound-delivery-transport-and-ssrf-pinning.md), [ADR-0007](ADR-0007-operations-console-replay-lineage-and-shared-ssrf.md), [ADR-0008](ADR-0008-vouchwire-rebrand-and-isolated-demo.md), [ADR-0009](ADR-0009-public-surface-telemetry-and-design-system.md)

## 1. Context and problem

Post-Batch-B architectural review identified six coupled tenant-integrity, cryptographic lifecycle, and ingress-security gaps:

1. `nexora.application.enabled` could be toggled in the catalog UI and API, yet `IngestionService`, `EndpointPingService`, `OperationsService`, and `DeliveryClaimService` never checked `application.enabled`.
2. Deleting an endpoint soft-deleted `nexora.endpoint` without locking the endpoint row or terminalizing queued `PENDING` deliveries, causing stale pending counts in workspace/application summaries and attention queues.
3. `EndpointService` and `IngestionService` supported explicit `'*'` wildcard subscriptions in Java/UI, whereas `V4__secure_foundation.sql` restricted `subscription.event_type` to `^[A-Za-z0-9._:-]{1,120}$`.
4. `V12` introduced `endpoint_secret.encryption_key_version`, but `SecretCipher` in `vouchwire-core` and `api` hardcoded `CURRENT_KEY_VERSION = 1` with no multi-key ring, startup validation, or re-encryption tooling.
5. `SessionService.verify()` executed an unconditional `UPDATE nexora.user_session SET last_seen_at = ?` on every authenticated API request (`NX-DEF-003`).
6. `application.yml` hardcoded `server.forward-headers-strategy: none`, leaving external TLS reverse-proxy deployments without trusted-CIDR IP/scheme extraction and explicit `Secure` enforcement on `XSRF-TOKEN` (`NX-DEF-007`).

## 2. Decision

1. **Forward-only schema migration (`V13__subscription_wildcard_and_pending_cleanup_index.sql`):**
   - Inspect `pg_constraint` joined to `pg_attribute` (`conkey = ARRAY[attnum]` for `nexora.subscription.event_type`), fail explicitly (`RAISE EXCEPTION`) unless count equals `1`, drop the unnamed `V4` constraint safely, and add `ck_subscription_event_type CHECK (event_type = '*' OR event_type ~ '^[A-Za-z0-9._:-]{1,120}$')`.
   - Add narrow partial index `ix_delivery_endpoint_pending_id ON nexora.delivery (endpoint_id, id) WHERE status = 'PENDING'` for endpoint deletion cleanup without duplicating `V5`/`V9`/`V11` indexes.
2. **Canonical lock order & lifecycle enforcement across `api` and `delivery-worker`:**
   - Enforce global lock acquisition order (`workspace_member`/advisory lock -> `application` -> `endpoint` -> `delivery` -> `delivery_attempt`/`endpoint_secret`) via **separate sequential SQL queries** rather than trusting planner join lock order inside one `JOIN ... FOR SHARE`.
   - When `application.enabled = false`: reject event ingestion (`before` `event_idempotency` insert), Test Ping, retry, replay, and batch replay with `409 APPLICATION_DISABLED`; skip worker claims while preserving `PENDING` rows; allow already-claimed `IN_FLIGHT` deliveries to finalize and expired leases to reap legitimately without losing real external HTTP state.
   - When `endpoint` transitions to `DELETED`: `EndpointService.delete()` locks `endpoint FOR UPDATE`, soft-deletes (`deleted_at = clock_timestamp()`), locks `PENDING` deliveries (`ORDER BY id ASC FOR UPDATE`), and marks them `FAILED / ENDPOINT_DELETED` (`next_attempt_at = NULL`). Post-delete `IN_FLIGHT` failures and expired leases record `FAILED / ENDPOINT_DELETED` (reserving `ENDPOINT_INACTIVE` strictly for `PAUSED`/`DISABLED`), while post-delete HTTP `2xx` successes still record `SUCCEEDED`. Exclude `ep.deleted_at IS NOT NULL` from `attentionDeliveries`.
   - Retry transient PostgreSQL `SQLSTATE 40P01` deadlocks (`<= 3` jittered attempts) exclusively for idempotent operations wrapped outside active transactions via `TransactionRetryExecutor` (`PROPAGATION_REQUIRES_NEW`).
3. **Multi-version `EncryptionKeyRing` (`vouchwire-core` + `api` + `delivery-worker`):**
   - Preserve existing AES-256-GCM wire format (`SecretKeySpec` direct 32-byte Base64, `"AES/GCM/NoPadding"`, 12-byte `SecureRandom` nonce, 128-bit tag, **zero AAD**) and `SecretCipher(String encodedKey)` backward compatibility (`B0_SECRET_ENCRYPTION_KEY` mapped to `v1`).
   - Support read-old / write-active key versions via `EncryptionKeyRing` (`vouchwire.b0.secrets.keys` / `keys-encoded` / `active-key-version`), startup DB compatibility verification (active missing keys fail fast; retired missing keys warn by default with optional `fail-on-missing-retired-keys=true`), and bounded restartable `EndpointSecretReencryptionService` (`DISABLED`/`DRY_RUN`/`EXECUTE`) writing per-workspace `SYSTEM` `audit_event` records.
4. **Atomic session activity throttling (`NX-DEF-003`):**
   - Enforce a configurable write-throttle interval (`session-activity-update-interval`, default `60s`) inside `SessionService.verify()` using independent `READ COMMITTED` statements and PostgreSQL `clock_timestamp()`: both the conditional `UPDATE` branch (`AND clock_timestamp() <= expires_at AND clock_timestamp() <= last_seen_at + idle`) and the no-update throttle fallback decision query evaluate live database clock state and hard-delete logout status right at the authentication decision point.
5. **Fail-closed trusted-proxy ingress & explicit `XSRF-TOKEN` `Secure` cookie (`NX-DEF-007`):**
   - Keep `server.forward-headers-strategy: none` and place `TrustedProxyFilter` at `@Order(Ordered.HIGHEST_PRECEDENCE + 2)` (after `RequestCorrelationFilter` and `SecurityHeadersFilter`, before `RateLimitFilter` and Spring Security).
   - Default `trusted-cidrs` and `allowed-hosts` to empty: untrusted socket peers have all forwarded headers ignored and stripped; empty `allowed-hosts` ignores `Forwarded host=` / `X-Forwarded-Host` while validating `Host`; trusted peers undergo binary IPv4/IPv6 CIDR right-to-left untrusted-hop stripping, size (`4096 B`) and hop (`16`) bounds, `400 INVALID_FORWARDED_HEADERS` on `Forwarded`/`X-Forwarded-*` conflicts, and complete removal of raw forwarded headers downstream.
   - Configure `CookieCsrfTokenRepository` `setCookieCustomizer` with `secure(authProperties.cookieSecure()).sameSite("Lax").path("/")`.

## 3. Alternatives considered and reasons for rejection

1. **Single `JOIN ... FOR SHARE` locking query:** Rejected because PostgreSQL's planner can invert join lock order dynamically under differing statistics, creating deadlock risk against `EndpointService.delete()` and worker paths.
2. **Dropping `subscription` constraint dynamically via `LIKE '%event_type%'`:** Rejected as ambiguous; replaced with an exact `pg_attribute` `conkey` count `= 1` assertion.
3. **Tomcat `RemoteIpValve` or Spring `ForwardedHeaderFilter` alone:** Rejected because `RemoteIpValve` matches IP strings via regex (fragile for compressed IPv6 and arbitrary CIDRs) without `Forwarded` or `PROXY_ALLOWED_HOSTS` support, whereas `ForwardedHeaderFilter` has no proxy CIDR trust boundary and fails to strip/reject conflicting headers.
4. **Cross-tenant global audit record during re-encryption:** Rejected because `nexora.audit_event.workspace_id` is `NOT NULL` and batch jobs must respect tenant isolation.

## 4. Consequences, evidence & operational implications

- **Positive:** Complete alignment between `application.enabled`, `endpoint` states, and worker queues; safe multi-key rotation and key retirement without secret exposure or downtime; reduced `user_session` write lock pressure with closed idle/absolute expiration races; fail-closed proxy IP/scheme/CSRF enforcement behind TLS offload.
- **Negative / Operational obligations:** Operators rotating keys must distribute the new decryption key across both `api` and `delivery-worker` before switching `active-key-version` and before removing old keys; multi-hop proxy operators must explicitly configure `PROXY_TRUSTED_CIDRS` (never broad private-network defaults).
- **Evidence and provenance:** Verified by clean Flyway `V1`–`V13` migrations, core unit suites, API & delivery-worker Testcontainers integration suites (`TransactionRetryExecutorTest`, `EndpointSecretKeyRingIntegrationIT`, `SessionServiceRaceIntegrationIT`, `TrustedProxyFilterTest`, `TrustedProxyCsrfIntegrationIT`, concurrent ingest/delete/worker race specs), `demo/seeder` verification, Vitest, Vite production bundle audit, WCAG/class audits, Compose validation, and targeted Playwright/Axe verification recorded in [verification.md](../../quality/verification.md).
- **Revisit triggers:** External KMS envelope key wrapping or scheduled background key rotation; multi-replica Redis-backed rate limiting; automated event payload retention purge job; hosted production egress `NetworkPolicy` rollout.
