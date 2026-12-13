# ADR-0007: Operations console, immutable-horizon replay lineage, and shared SSRF validation

- **ADR ID:** ADR-0007
- **Date:** 2026-12-14
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner (B2 Full Implementation Authorization)
- **Independent Review:** Pending final Product Owner checkpoint review
- **Extends:** [ADR-0001](ADR-0001-modular-monolith-with-independent-worker.md), [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md), [ADR-0003](ADR-0003-versioned-api-and-error-envelope.md), [ADR-0006](ADR-0006-outbound-delivery-transport-and-ssrf-pinning.md)

## 1. Context

Milestone B2 turns the B0 delivery engine into an interactive Event Operations Console and Delivery Inspector while closing deferred architectural findings (`NX-DEF-001`–`002`, `004`–`006`, `008`–`011`). Operating on real tenant events, delivery attempts, signing secrets, and recovery mutations introduces four coupled architectural decisions:

1. Avoiding duplicate bounded DNS/SSRF validation implementations between `api` (`EndpointUrlPolicy`) and `delivery-worker` (`NettyBoundedDnsResolver`) without leaking transport-layer HTTP dependencies into `nexora-core`.
2. Enforcing single-lineage replay (`D0 -> D1 -> D2`), bounded batch recovery, and immutable `event.retry_horizon_at` under concurrent operator mutations.
3. Paginating high-volume operational tables (`event`, `delivery`, `audit_event`) and safely inspecting event payloads without offset scans, unbounded memory buffering, or HTML/XSS execution.
4. Allowing operators to reactivate endpoints disabled for `SECURITY` without bypassing SSRF validation.

## 2. Decision

1. **Consolidate `BoundedNettyDnsResolver` inside `nexora-core`:** Move the core `AutoCloseable` Netty NIO UDP+TCP resolver (`NoopDnsCache`, `NoopDnsCnameCache`, `completeOncePreferredResolved(false)`, bounded concurrency) into `nexora-core`. `delivery-worker`'s `NettyBoundedDnsResolver` adapts it to Apache HttpClient's `DnsResolver`, while `api`'s `EndpointUrlPolicy` invokes `DestinationUrlPolicy.validate(...)` directly with the shared instance on both endpoint registration and `DISABLED -> ACTIVE` reactivation.
2. **Preserve `event.retry_horizon_at` as canonical and enforce replay invariants at SQL boundaries:**
   - Do **not** add `delivery.retry_horizon_at`. Replays inherit `event.retry_horizon_at` and reject expired events with `409 RETRY_HORIZON_EXHAUSTED`.
   - Enforce single-child replay (`uq_delivery_replay_child`) via atomic `INSERT ... ON CONFLICT (replay_of_delivery_id) WHERE replay_of_delivery_id IS NOT NULL DO NOTHING RETURNING id`, preventing PostgreSQL `25P02` transaction aborts under concurrent replay races.
   - Bound endpoint batch replay (`POST .../endpoints/{endpointId}/deliveries/replay`) at `limit <= 50` under `FOR UPDATE OF endpoint` + `FOR UPDATE OF d SKIP LOCKED`.
   - Guard secret retirement so the last active `endpoint_secret` cannot be retired (`409 LAST_ACTIVE_SECRET`).
3. **Keyset cursor pagination + additive `V9` indexes + safe `64 KiB` payload preview:**
   - Cursor-paginate `/events`, `/deliveries`, and `/audit-events` (`ORDER BY <ts> DESC, id DESC`, max `limit = 100`, opaque Base64URL cursor returning `400 INVALID_CURSOR` on malformed input) backed by `V9__event_operations_indexes.sql`.
   - Render bounded (`<= 64 KiB`) UTF-8 / pretty-printed JSON payload previews with explicit `purged`, `binary`, `truncated`, and `prettyJson` indicators, escaped text only, never logged.
4. **Purpose-built React + CSS/SVG frontend over generic chart/motion libraries:**
   - Extend Aurora Instrument (`Abyssal` / `Glacier` Light & Dark) with an interactive semantic SVG replay-lineage graph (`ReplayLineageGraph`), accessible one-time credential reveal (`RevealSecretModal` built on `react-aria-components`), URL-synchronized inspector filters, route `ErrorBoundary` (`NX-DEF-006`), `15 s` API client timeout (`NX-DEF-011`), and `prefers-reduced-motion`-honoring CSS motion rather than adding heavy charting or JS animation runtimes.

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **Shared `BoundedNettyDnsResolver` in `nexora-core` + `V9` indexes + custom SVG DAG (Chosen)** | Single async DNS core, additive Postgres indexes, lightweight semantic UI components | Zero policy drift between ingestion/registration/delivery; preserves `event.retry_horizon_at`; small frontend bundle (`InspectorPage` ~27 kB, `ApplicationPage` ~29 kB) | Requires maintaining `netty-resolver-dns` in `nexora-core` and custom SVG layout rules for longer lineage chains |
| **Separate `InetAddress` timeout wrapper in `api` (`EndpointUrlPolicy`)** | Keep `netty-resolver-dns` solely in `delivery-worker` | Smaller `nexora-core` dependency footprint | Native `getaddrinfo()` ignores thread interrupts; risks divergence in A/AAAA mixed RRset rejection between registration and delivery |
| **Per-delivery mutable `retry_horizon_at` on replay + offset pagination** | Reset horizon per replay and use `OFFSET`/`LIMIT` | Familiar UX for indefinite replays | Violates finite retry horizon safety, breaks lineage audit clarity, and degrades query latency at scale |
| **Adopt Framer Motion + full dashboard chart package** | Prebuilt animation + diagram libraries | Quick boilerplate setup | Adds unnecessary JS weight against `performance-budget.md` without matching Aurora Instrument keyboard/reduced-motion control |

## 4. Consequences, Evidence & Revisit Triggers

- **Positive:** One SSRF/DNS policy across registration, reactivation, and worker dispatch; atomic concurrent replay integrity (`OperationsIntegrationIT`); verified role separation (`VIEWER` read-only vs `MAINTAINER`/`OWNER`); WCAG 2.2 AA compliance across populated console and inspector flows (`contrast-audit.mjs` + `@axe-core/playwright`).
- **Negative / Limits:** Delivery Inspector and Console are verified locally via Testcontainers, multi-module Docker builds, Vitest, and Playwright; production egress firewalling (`NetworkPolicy`/VPC), `NX-DEF-003` throttled session-touch optimization, and `NX-DEF-007` TLS-offload CSRF cookie hardening remain pre-deployment requirements.
- **Revisit triggers:**
  - Introduce asynchronous background batch-replay job orchestration if `limit = 50` proves insufficient for bulk incident recovery.
  - Implement `NX-DEF-003` throttled `last_seen_at` session writes before sustained production traffic benchmarking.
  - Enable `NX-DEF-007` forwarded/secure XSRF cookie customizer before any reverse-proxy TLS-terminated deployment.
