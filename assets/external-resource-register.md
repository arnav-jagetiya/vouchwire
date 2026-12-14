# NEXORA external resource discovery and evaluation register

Project instance of the canonical Engineering Playbook v1.1.0 companion register. Finding, acquisition, installation, authentication, integration, and verification are separate states.

## 1. Research and evaluation log

| Entry | Category | Resource and official source | Decision | Evaluation | Rationale |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Backend platform | [Spring Boot](https://spring.io/projects/spring-boot) | Adopt | Java 21 compatible; approved baseline; Apache-2.0 upstream; exact dependency/license verification pending | Mature Actuator, validation, JDBC, configuration, and Maven integration without custom platform code |
| RES-002 | Persistence | [PostgreSQL](https://www.postgresql.org/) + [Flyway](https://www.red-gate.com/products/flyway/) | Adopt | Approved system of record/coordinator; real-engine integration required | Transactions, constraints, locking, and explicit forward migrations match delivery invariants |
| RES-003 | Frontend platform | [React](https://react.dev/) + [Vite](https://vite.dev/) + [TypeScript](https://www.typescriptlang.org/) | Adopt | Strict browser boundary and build tooling; approved baseline | Feature composition, type safety, lazy routes, and reproducible production builds |
| RES-004 | Icons | [Lucide](https://lucide.dev/) | Adopt | Cohesive 2px SVG grammar; tree-shakeable React exports; ISC license to verify from installed package | Accessible consistent icons without custom SVG provenance risk |
| `RES-005` | Fonts | [@fontsource-variable/geist](https://vercel.com/font) via [Fontsource](https://fontsource.org/) | Adopt (Geist + Geist Mono; Manrope uninstalled in B4) | Variable self-hosted open-license OFL-1.1 UI & monospace fonts; unused Manrope removed to cut bloat | Cohesive neo-grotesque Sans + crisp tabular Mono with zero third-party font requests |
| RES-006 | Design/component references | Official React, React Router, MDN, WAI-ARIA APG and WCAG documentation | Reference Only | Native semantics first; no complex widget library justified for Batch 1 | Avoid a heavy component dependency for navigation, theme controls, and feedback primitives |
| RES-007 | IANA IPv4 & IPv6 Allocation and Special-Purpose Registries | [IANA IPv4 Space](https://www.iana.org/assignments/ipv4-address-space/ipv4-address-space.csv), [IANA IPv4 Special](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry-1.csv), [IANA IPv6 GUA](https://www.iana.org/assignments/ipv6-unicast-address-assignments/ipv6-unicast-address-assignments.csv), [IANA IPv6 Special](https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry-1.csv) | Adopt (Static Snapshot) | Bundled verbatim in `backend/core/src/main/resources/iana/`; retrieved 2026-12-13; verified by `IanaCsvParser` strict schema checks | Reproducible positive-allocation + special-purpose SSRF policy with zero runtime registry fetches |
| RES-008 | Apache HttpClient 5 & Netty DNS Resolver | [Apache HttpClient 5](https://hc.apache.org/httpcomponents-client-5.5.x/) (`5.5.1`), [Netty DNS Resolver](https://netty.io/) (`4.1.128.Final`) | Adopt | Managed by Spring Boot `3.5.7` BOM; Apache-2.0 upstream; verified by `dependencyConvergence` and transport/DNS integration tests | Connection-time IP pinning preserving SNI/cert validation and non-blocking wire-timeout NIO DNS cancellation |

## 2. Acquisition and provenance inventory

| Entry | Exact version / commit | License and attribution | Acquisition method | Local modifications | Commercial use verified |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Spring Boot 3.5.7; transitive versions via Maven BOM | Apache-2.0 expected; verify from resolved artifacts | Maven Central | None | Pending resolved-artifact check |
| RES-002 | PostgreSQL 17 image; Flyway via Spring Boot BOM | PostgreSQL License / Flyway licensing to inspect | Docker Hub / Maven Central | Project SQL only | Pending image/artifact check |
| RES-003 | Exact versions in `frontend/package-lock.json` after installation | Package licenses to inspect | npm | None | Pending lockfile audit |
| RES-004 | Exact version in lockfile after installation | ISC expected; preserve package notices | npm | None | Pending installed-package check |
| RES-005 | `@fontsource-variable/geist` (`5.3.1`), `@fontsource-variable/geist-mono` (`5.3.1`) | SIL OFL-1.1 | npm (`frontend/package-lock.json`) | None | Yes (OFL-1.1 verified in package metadata) |
| RES-007 | 2026-12-13 CSV snapshots (`ipv4-address-space.csv` SHA-256 `3CC77AFCBC7A26C1716813A9B08C168E078F82ADA22F3855D2466BA085B6D051`; `iana-ipv4-special-registry-1.csv` `EB6A86019369DFAA928CE6122A9FFA64A60478654EA3122EFD146892695D955B`; `ipv6-unicast-address-assignments.csv` `65D96C4FB7BFE5E314BB5832EDB2F1957CFCFE764A7D983485A4E1704011EF18`; `iana-ipv6-special-registry-1.csv` `BF56772AEF97FBF9B4A27C98B8511F2BB1BA96DA4B9CCC12AB203A2496FABA66`) | Public IANA registry data | Direct HTTPS download during B0.4 BUILD | None (verbatim files) | N/A (public standards registry) |
| RES-008 | `org.apache.httpcomponents.client5:httpclient5:5.5.1` (`httpcore5:5.3.6`); `io.netty:netty-resolver-dns:4.1.128.Final` | Apache-2.0 | Maven Central via Spring Boot 3.5.7 BOM | None | Verified Apache-2.0 via Maven BOM/Central |

## 3. Integration and verification tracker

| Entry | Installed | Authenticated | Integrated | Live verification evidence | Limitations / remaining checks |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Pending | N/A | Pending | Not run | Build, tests, health, logs, errors, license |
| RES-002 | Pending | N/A | Pending | Not run | PostgreSQL/Flyway/Compose evidence |
| RES-003 | Pending | N/A | Pending | Not run | Lockfile, typecheck, lint, tests, build |
| RES-004 | Pending | N/A | Pending | Not run | Tree-shaken bundle and accessibility |
| RES-005 | Pending | N/A | Pending | Not run | License, font loading, CLS and themes |
| RES-006 | N/A | N/A | Reference only | Canonical modules and official docs to cite during implementation | No third-party UI code copied |
| RES-007 | Bundled (`iana/*.csv`) | N/A | Integrated (`nexora-core`) | `IanaCsvParserTest`, `IpAddressPolicyTest`, `DestinationUrlPolicyTest` | Requires explicit PR review for future IANA allocations (`2001::/23`, `2002::/16` are excluded IANA-assigned non-RIR ranges; AS112/AMT sinks conservatively blocked) |
| RES-008 | Installed (Maven) | N/A | Integrated (`delivery-worker`) | `NettyBoundedDnsResolverTest`, `OutboundHttpDeliveryTransportIT` | Live VPC/NetworkPolicy egress firewalling still required before production go-live |

No entry may be described as verified merely because its package installed. Update exact versions, licenses, and evidence after actual resolution and integration checks.
