# Architecture Decision Records

ADRs follow Engineering Playbook v1.1.0 module 07 and its canonical Architecture & ADR Template. They contain project decisions rather than copies of general standards. Accepted history changes only through supersession with bidirectional links.

| ID | Status | Decision |
| --- | --- | --- |
| [ADR-0001](ADR-0001-modular-monolith-with-independent-worker.md) | Accepted | Modular monolith with an independently executable delivery worker. |
| [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md) | Accepted | PostgreSQL as system of record/coordinator and forward-only Flyway migrations. |
| [ADR-0003](ADR-0003-versioned-api-and-error-envelope.md) | Accepted | `/api/v1`, strict DTOs, and correlated canonical error envelopes. |
| [ADR-0004](ADR-0004-spectral-fusion-token-theming.md) | Superseded by [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md) | Spectral Fusion semantic tokens with System-default Light/Dark themes. |
| [ADR-0005](ADR-0005-httpOnly-cookie-server-side-sessions.md) | Accepted | HttpOnly cookie-backed server-side sessions in PostgreSQL with CSRF double-submit; machine credentials deferred as a separate credential type. |
| [ADR-0006](ADR-0006-outbound-delivery-transport-and-ssrf-pinning.md) | Accepted | Outbound delivery via Apache HttpClient 5.5.1, bounded Netty async DNS pinning, authoritative IANA eligibility snapshots, `V8` `content_type`, and shared pure-Java `nexora-core` (renamed `vouchwire-core` in B3). |
| [ADR-0007](ADR-0007-operations-console-replay-lineage-and-shared-ssrf.md) | Accepted | Operations Console, immutable-horizon replay lineage, `V9` keyset indexes, `64 KiB` safe payload preview, and shared `BoundedNettyDnsResolver` across `api` and `delivery-worker`. |
| [ADR-0008](ADR-0008-vouchwire-rebrand-and-isolated-demo.md) | Accepted | Vouchwire public rebrand, Option A preservation of `nexora` PostgreSQL schema and `V1`–`V9`, pre-1.0 compatibility bridge (`V10`), and isolated demo runtime. |
| [ADR-0009](ADR-0009-public-surface-telemetry-and-design-system.md) | Accepted (UI shell & palette tokens amended by [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md)) | Smart public root routing, strict two-layer tokens, telemetry summaries (`V11`), SSRF-pinned `POST .../ping`, and fail-fast key defaults. |
| [ADR-0010](ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md) | Accepted | Tenant application/endpoint lifecycle enforcement (`V13`), canonical lock order, multi-version `EncryptionKeyRing`, session throttling (`NX-DEF-003`), and fail-closed `TrustedProxyFilter` + CSRF (`NX-DEF-007`). |
| [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md) | Superseded by [ADR-0012](ADR-0012-abyssal-observatory-tokens-and-shell.md) | SignalLine unified horizontal `SignalShell`, consolidated Surveyor Linen / Night Chart tokens with legacy `vouchwire-palette` migration, and responsive `ContextualActionDrawer`. |
| [ADR-0012](ADR-0012-abyssal-observatory-tokens-and-shell.md) | Accepted | Abyssal Observatory visual identity, neutral Obsidian Dark / Porcelain White two-layer tokens, and refined shared operational/public chrome. |
| [ADR-0013](ADR-0013-payload-retention-and-dual-artifact-recovery.md) | Accepted | Opt-in 90-day bounded payload retention purge (`V14`) and dual-artifact PostgreSQL + `EncryptionKeyRing` recovery (`RPO <= 24h`, `RTO < 1h`). |
| [ADR-0014](ADR-0014-three-theme-abyssal-glacier-ember.md) | Accepted | Three-theme design system (`Abyssal Aurora`, `Glacier`, `Solar Ember`) on canonical `data-theme`, superseding only `ADR-0012` two-ground color tokens. |

Each ADR records its tier, owner/reviewer status, context, decision, at least two realistic alternatives, positive and negative consequences, evidence/provenance, and concrete revisit triggers. Independent implementation/design review remains explicitly pending where it has not occurred.
