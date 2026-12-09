# ADR-0005: Authenticate browsers with HttpOnly cookie-backed server-side sessions

- **ADR ID:** ADR-0005
- **Date:** 2026-12-10
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** WrenchitCode (session architecture); Product Owner (authentication baseline)
- **Reviewers:** Engineering Playbook v1.1.0 modules 13 (security) and 19 (API) applied; independent implementation review pending

## 1. Context

Batch 2 introduces browser login for the NEXORA control plane. The Playbook authentication/credential gate requires cookie sessions with `HttpOnly`, `Secure`, appropriate `SameSite`, expiration, revocation, and CSRF/origin defenses — and requires machine credentials to be an independent credential type, not the same token (deferred to a later batch). The system of record is PostgreSQL (ADR-0002); no cache or identity infrastructure has demonstrated need yet. Sessions must be revocable immediately (role removal, last-owner deletion, sign-out) and must survive API restarts and multiple replicas without shared process state.

## 2. Decision

Browser sessions are server-side records in `nexora.user_session`, presented as an opaque cookie:

- **Token:** 32 bytes from `SecureRandom`, hex-encoded. The cookie carries the raw token; PostgreSQL stores only its SHA-256 digest (`token_hash char(64)`, unique). A database leak therefore yields no usable credentials.
- **Cookie:** `nexora_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` controlled by `nexora.auth.cookie-secure` which defaults to `true` (only the `local` profile relaxes it). It is issued by both `POST /api/v1/auth/register` and `POST /api/v1/auth/login` — registering authenticates the browser immediately — and cleared by `POST /api/v1/auth/logout`. The token never enters `localStorage`, JavaScript, or URLs.
- **Verification:** a stateless per-request filter hashes the presented token and looks it up; no server memory, so replicas are equivalent and restarts do not invalidate sessions. Expired sessions are hard-deleted when presented (self-purging) and membership/user deletions cascade.
- **Expiry:** sliding idle timeout (`last_seen_at` + `session-idle-minutes`, default 30) plus absolute cap (`expires_at`, `session-absolute-hours`, default 12). Both checked on every request.
- **Revocation:** `DELETE FROM nexora.user_session WHERE id = ?` on logout, and cascade on user/workspace-membership removal. Revocation is effective on the next request.
- **CSRF:** Spring Security `CookieCsrfTokenRepository.withHttpOnlyFalse` (double-submit with a readable `XSRF-TOKEN` cookie); every mutation — including public `register`/`login` — must echo the token in `X-XSRF-TOKEN`, bootstrapped via `GET /api/v1/auth/csrf`, which returns `{headerName, parameterName, token}`.
- **Passwords:** BCrypt hashes via `spring-security-crypto`; plaintext exists only transiently inside the validated request DTO.
- **Failure behavior:** missing/invalid session → `401 AUTH_REQUIRED`; authenticated but insufficient role → `403` (`ACCESS_DENIED`/`WORKSPACE_ROLE_INSUFFICIENT`); cross-tenant identifiers resolve as `404` so existence is not disclosed (Playbook tenant-isolation gate).

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **DB-backed cookie session (Chosen)** | Opaque token, SHA-256 at rest, stateful verify in PostgreSQL | Immediate revocation, no new infrastructure, XSS-resistant (HttpOnly), replicas equivalent | One indexed lookup per authenticated request; idle-window DB write |
| **Stateless JWT bearer** | Signed self-contained token, typically in `Authorization` | Zero verification lookups; easy horizontal verification | No immediate revocation without a server-side denylist (which reintroduces the state this avoids); JS-readable storage is XSS-exfilable; claim-versioning complexity |
| **Spring Session with Redis** | Framework-managed sessions in a cache | Fast verify; built-in cluster support | Introduces Redis with no demonstrated need (Playbook: add infrastructure only when proven); revocation/queries still need a durable record of truth |
| **External OAuth2/OIDC IdP** | Delegate identity to a provider | SSO, mature flows | Control-plane roles and machine credentials remain custom work regardless; heavier Batch 2 scope, and the local-development tier has no IdP requirement |

## 4. Consequences & Trade-Offs

- **Positive:** sign-out and administrative removal are immediately effective; no secret token material at rest; CSRF/origin defenses satisfy the credential gate for browsers; the same table supports later per-session audit ("where is this account active").
- **Negative:** every authenticated request costs one indexed primary-key-shaped lookup plus a `last_seen_at` update — acceptable at this tier; revisit before load-bearing scale. Rows for sessions that are never presented again expire only by `expires_at` presentation or cascade, so an unattended cleanup sweep may become worthwhile.
- **Security/integrity/scale:** raw tokens appear only in the cookie and never in logs (request logging already excludes cookies and Authorization per Batch 1). Machine credentials MUST NOT reuse this table or cookie (independent issuance, scope, storage, expiry, revocation — threat-model gate remains open). `SameSite=Lax` permits top-level GET navigations; all state changes are POST/PUT/DELETE behind the CSRF header. `forward-headers-strategy: none` keeps the secure-cookie decision under explicit operator configuration.

## 5. Evidence & Provenance

- Playbook v1.1.0 authentication/credential gate (browser cookie sessions: HttpOnly/Secure/SameSite, expiry, revocation, CSRF; machine credentials separate).
- Implemented in `SecurityConfig`, `SessionService`, `AuthController`, `user_session` (V2__core_platform.sql), `nexora.auth` properties; verified by `CorePlatformIntegrationIT` (lifecycle, CSRF bootstrap/enforcement, idle expiry purge, revocation) and `e2e/core-flow.spec.ts` against the Compose stack; results in `docs/quality/verification.md`.

## 6. Revisit Triggers

Revisit (or supersede) if: authenticated-request DB lookups measurably constrain scale (introduce a shared cache in front of `user_session`, keeping PostgreSQL authoritative); external SSO becomes a product requirement (OIDC federation beside, not replacing, workspace roles); device-bound or step-up authentication enters scope; or an unattended expiry sweep becomes necessary for storage hygiene.
