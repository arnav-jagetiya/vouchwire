# NEXORA external resource discovery and evaluation register

Project instance of the canonical Engineering Playbook v1.1.0 companion register. Finding, acquisition, installation, authentication, integration, and verification are separate states.

## 1. Research and evaluation log

| Entry | Category | Resource and official source | Decision | Evaluation | Rationale |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Backend platform | [Spring Boot](https://spring.io/projects/spring-boot) | Adopt | Java 21 compatible; approved baseline; Apache-2.0 upstream; exact dependency/license verification pending | Mature Actuator, validation, JDBC, configuration, and Maven integration without custom platform code |
| RES-002 | Persistence | [PostgreSQL](https://www.postgresql.org/) + [Flyway](https://www.red-gate.com/products/flyway/) | Adopt | Approved system of record/coordinator; real-engine integration required | Transactions, constraints, locking, and explicit forward migrations match delivery invariants |
| RES-003 | Frontend platform | [React](https://react.dev/) + [Vite](https://vite.dev/) + [TypeScript](https://www.typescriptlang.org/) | Adopt | Strict browser boundary and build tooling; approved baseline | Feature composition, type safety, lazy routes, and reproducible production builds |
| RES-004 | Icons | [Lucide](https://lucide.dev/) | Adopt | Cohesive 2px SVG grammar; tree-shakeable React exports; ISC license to verify from installed package | Accessible consistent icons without custom SVG provenance risk |
| RES-005 | Fonts | [Manrope](https://github.com/sharanda/manrope) via [Fontsource](https://fontsource.org/) | Adopt | Variable self-hosted open-license font; exact package license/integration to verify | Distinct readable UI typography with no third-party runtime font request |
| RES-006 | Design/component references | Official React, React Router, MDN, WAI-ARIA APG and WCAG documentation | Reference Only | Native semantics first; no complex widget library justified for Batch 1 | Avoid a heavy component dependency for navigation, theme controls, and feedback primitives |

## 2. Acquisition and provenance inventory

| Entry | Exact version / commit | License and attribution | Acquisition method | Local modifications | Commercial use verified |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Spring Boot 3.5.7; transitive versions via Maven BOM | Apache-2.0 expected; verify from resolved artifacts | Maven Central | None | Pending resolved-artifact check |
| RES-002 | PostgreSQL 17 image; Flyway via Spring Boot BOM | PostgreSQL License / Flyway licensing to inspect | Docker Hub / Maven Central | Project SQL only | Pending image/artifact check |
| RES-003 | Exact versions in `frontend/package-lock.json` after installation | Package licenses to inspect | npm | None | Pending lockfile audit |
| RES-004 | Exact version in lockfile after installation | ISC expected; preserve package notices | npm | None | Pending installed-package check |
| RES-005 | Exact version in lockfile after installation | OFL expected for Manrope; preserve package notices | npm | None | Pending installed-package check |

## 3. Integration and verification tracker

| Entry | Installed | Authenticated | Integrated | Live verification evidence | Limitations / remaining checks |
| --- | --- | --- | --- | --- | --- |
| RES-001 | Pending | N/A | Pending | Not run | Build, tests, health, logs, errors, license |
| RES-002 | Pending | N/A | Pending | Not run | PostgreSQL/Flyway/Compose evidence |
| RES-003 | Pending | N/A | Pending | Not run | Lockfile, typecheck, lint, tests, build |
| RES-004 | Pending | N/A | Pending | Not run | Tree-shaken bundle and accessibility |
| RES-005 | Pending | N/A | Pending | Not run | License, font loading, CLS and themes |
| RES-006 | N/A | N/A | Reference only | Canonical modules and official docs to cite during implementation | No third-party UI code copied |

No entry may be described as verified merely because its package installed. Update exact versions, licenses, and evidence after actual resolution and integration checks.
