# ADR-0006: Outbound delivery transport, async DNS pinning, and shared security core

- **ADR ID:** ADR-0006
- **Date:** 2026-12-13
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner (B0.4 BUILD Authorization)
- **Extends:** [ADR-0001](ADR-0001-modular-monolith-with-independent-worker.md), [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md)

## 1. Context

`delivery-worker` requires an outbound HTTPS webhook dispatcher behind `DeliveryExecutor` implementing Standard Webhooks v1 multi-secret signing, original `Content-Type` preservation, fenced `HTTP 410` / `SECURITY` endpoint protection, and defense against SSRF, DNS rebinding, redirect pivots, and slow-loris / memory exhaustion — without pulling API Spring Web dependencies into `delivery-worker` ([ADR-0001](ADR-0001-modular-monolith-with-independent-worker.md)).

## 2. Decision

1. **Pure-Java shared `backend/core` (`nexora-core`) module:** Extract framework-independent cryptography (`SecretCipher`), Standard Webhooks v1 multi-signing (`StandardWebhookSigner`), strict IANA CSV parsing (`IanaCsvParser`), and two-stage IANA destination eligibility (`IpAddressPolicy`, `DestinationUrlPolicy`) into `nexora-core` consumed by both `api` and `delivery-worker`.
2. **Authoritative two-stage destination eligibility:** Bundle static, version-controlled snapshots of the four IANA IPv4/IPv6 allocation and special-purpose CSV registries inside `nexora-core`. Require positive allocation evidence (`ALLOCATED`/`LEGACY` IPv4 `/8`; `ALLOCATED` RIR IPv6 prefix inside `2000::/3`, excluding IANA-assigned non-RIR ranges such as `2001::/23` and `2002::/16` as well as reserved/unallocated space), then enforce special-purpose and conservative non-webhook exclusions. Unknown statuses, unknown designations, or malformed snapshots fail closed.
3. **Bounded asynchronous NIO DNS (`io.netty:netty-resolver-dns`):** Perform fresh (`NoopDnsCache`, `NoopDnsCnameCache`) per-attempt DNS lookups over NIO UDP+TCP with wire query timeouts, `Future.cancel(true)` cancellation, bounded in-flight semaphore, and `completeOncePreferredResolved(false)` so both `A` and `AAAA` RRsets are validated before connection.
4. **Apache HttpClient `5.5.1` (`PoolingHttpClientConnectionManagerBuilder` + `DefaultClientTlsStrategy`):** Connect strictly to the validated pinned `InetAddress` while preserving original hostname TLS SNI, X.509 hostname verification, and `Host` header; disable redirects (`disableRedirectHandling()`), automatic retries, and cross-attempt connection reuse (`(req, res, ctx) -> false`); inspect only the HTTP status code and close responses immediately without buffering bodies; enforce `attemptTimeout + 5s <= lease.duration`.
5. **Forward-only `V8__event_content_type.sql` (`ADR-0002`):** Add `nexora.event.content_type` (`NOT NULL DEFAULT 'application/json'`, CR/LF check) and enforce strict `MediaType` validation on ingestion while keeping `request_fingerprint` (`(eventType, payload)`) unchanged so the original event's `content_type` remains authoritative on duplicates.

## 3. Alternatives Considered

| Option                                                       | Summary                                                                    | Pros                                                                                                           | Cons / Why Not Chosen                                                                                                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Netty DNS + Apache HttpClient 5 + `nexora-core` (Chosen)** | BOM-managed async NIO DNS + pinned-IP HttpClient 5 + shared pure-Java core | True NIO query cancellation, SNI preservation without URI rewriting, shared SSRF/crypto single source of truth | Slightly larger worker dependency graph (`httpclient5`, `netty-resolver-dns`)                                                                               |
| **JDK `HttpClient` + `InetAddress.getAllByName()` pool**     | Standard library only                                                      | Zero new Maven dependencies                                                                                    | Native `getaddrinfo()` ignores `Thread.interrupt()` (pool exhaustion risk); `HttpClient` lacks per-request socket pinning without mutating URI/breaking SNI |
| **Denylist-only SSRF check over `2000::/3`**                 | Block known special CIDRs only                                             | Simpler code                                                                                                   | Incorrectly permits unallocated/reserved `2000::/3` ranges and IANA-assigned non-RIR ranges (`2001::/23`, `2002::/16`)                                      |

## 4. Consequences & Safeguards

- **Positive:** Eliminates `api`/`worker` policy drift; guarantees DNS rebinding/TOCTOU resistance at the JVM layer; preserves `B0.3` locking, fencing, and default-disabled fail-fast worker semantics.
- **Negative / Limits:** In-JVM SSRF enforcement is still paired with mandatory production VPC/NetworkPolicy egress firewalling; `completeOncePreferredResolved(false)` fails lookups if an upstream resolver blackholes IPv6 `AAAA` queries without responding.
- **No production go-live claim:** Production readiness requires mandatory egress firewalling, hosted CI execution, and deployment verification beyond local Testcontainers runs.

## 5. Evidence & Provenance

- **Outbound HTTP transport & DNS pinning (`B0.4` / `B3`):** Implemented in `vouchwire-core` (`DestinationUrlPolicy`, `IpAddressPolicy`, `CidrBlock`, `IanaCsvParser`, `BoundedNettyDnsResolver`), `vouchwire-api` (`EndpointUrlPolicy`, `EndpointPingService` for SSRF-pinned `POST .../ping` parity per `ADR-0007` and `ADR-0009`), and `vouchwire-delivery-worker` (`OutboundHttpDeliveryExecutor` configuring Apache HttpClient 5 socket-pinned DNS resolution, `TimeValue.ZERO_MILLISECONDS` TTL, disabled redirects, and non-reusable connections).
- **Verification record:** Covered by `DestinationUrlPolicyTest`, `IpAddressPolicyTest`, `IanaCsvParserTest`, `OutboundHttpDeliveryTransportIT`, `EndpointPingServiceTest`, and `DeliveryEngineIntegrationIT` across local Testcontainers PostgreSQL and GitHub Actions CI (`docs/quality/verification.md`).

## 6. Revisit Triggers

- Adopting a dedicated outbound egress proxy or Envoy/Cilium L7 sidecar that supersedes in-JVM socket pinning while preserving identical IANA IPv4/IPv6 eligibility guarantees.
- Supporting HTTP/2 or mTLS client-certificate authentication for outbound webhook targets.
- Changes to JVM / Apache HttpClient 5.x DNS resolution hooks or Netty async resolver timeout/fallback behavior.
