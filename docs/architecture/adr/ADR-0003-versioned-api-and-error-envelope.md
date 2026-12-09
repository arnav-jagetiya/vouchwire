# ADR-0003: Version REST contracts and standardize correlated error envelopes

- **ADR ID:** ADR-0003
- **Date:** 2026-12-09
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner (versioned REST baseline); WrenchitCode (canonical contract reconciliation)
- **Reviewers:** Engineering Playbook v1.1.0 modules 18–21 applied; independent implementation review pending

## 1. Context

Clients need predictable API evolution, strict transport boundaries, actionable validation feedback, and support-safe diagnostics. The initial provisional RFC 9457-shaped proposal did not match canonical Playbook module 18's error envelope or correlation requirements and was rejected before implementation.

## 2. Decision

Place product REST resources under `/api/v1`. Use dedicated request/response DTOs with strict unknown-field rejection and bounded Bean Validation. Return `application/json` errors as `{ "error": { "code", "message", "correlationId", "details" } }`, with `details: [{field, reason}]` when actionable. Accept a bounded valid `X-Request-ID` or generate one, return it, attach it to sanitized structured logs, and never expose internal stack/SQL details. Reserve `/actuator` for probes.

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **URI version + canonical envelope (Chosen)** | `/api/v1` and Playbook error shape with correlation | Explicit routing, stable client parsing, aligned support logs | URI versions require deliberate migration; custom envelope needs contract tests |
| **Header/media-type versioning** | Version through Accept or custom headers | Stable URIs and rich negotiation | Less visible/routable and more client/proxy complexity for current needs |
| **RFC 9457 Problem Details** | Standard `type/title/status/detail/instance` body | Broad standard semantics and framework support | Does not match the canonical NEXORA envelope/example or required details/correlation shape |
| **Framework default/ad-hoc errors** | Use default Boot bodies per failure | Minimal implementation | Inconsistent contracts and no stable domain codes or correlation guarantee |

## 4. Consequences & Trade-Offs

- **Positive:** Stable codes support clients; all validation errors can be returned together; correlation improves diagnosis without exposing internals.
- **Negative:** Every new exception/category needs deliberate mapping; contract tests must protect the envelope and prevent sensitive message leakage.
- **Security/integrity/scale:** Strict DTOs prevent over-posting. Unknown/out-of-tenant resources must not leak existence in later features. Correlation IDs are validated, never trusted as safe log text. Versioning does not replace idempotency or bounded pagination.

## 5. Evidence & Provenance

- Approved Foundation requires `/api/v1` and structured validation/error conventions.
- Canonical Engineering Playbook v1.1.0 modules 18–21 provide the error envelope, DTO, validation, safe logging, and correlation requirements.
- Contract and failure-path results will be linked from `docs/quality/verification.md`; no test result is asserted by this ADR.

## 6. Revisit Triggers

Add a contract version for breaking field/status/error changes. Revisit the envelope only through a superseding ADR and Playbook-compatible migration if external standards or multi-client requirements provide a concrete interoperability need.
