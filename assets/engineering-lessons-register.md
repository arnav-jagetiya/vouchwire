# Vouchwire (formerly NEXORA) engineering lessons and anti-patterns register

Entries preserve the canonical distinction between observed evidence, inferred risk, and recommendation. References identify working-tree/commit evidence across project milestones.

## Documented historical incidents / verified evidence

| ID | Date and reference | Summary and qualifications | Preventive control |
| --- | --- | --- | --- |
| NX-LES-001 | 2026-12-09; uncommitted working tree | Provisional governance was drafted before the canonical Playbook archive was accessible. It was not claimed as Playbook-compliant and was reconciled only after all canonical source was read. | Block canonical governance/implementation until the supplied README, VERSION, modules, assets, and templates can actually be read. |
| NX-LES-002 | 2026-12-09; attachment/filesystem inspection | An attachment link initially had no corresponding ZIP on disk. Filesystem and blob checks established the upload was inaccessible; no source content was inferred. | Verify archive bytes and entry inventory before claiming source inspection. |
| NX-LES-003 | 2026-12-14; B3 package & config rebrand | An initial automated replacement intended for `.nexora` property/path identifiers matched PostgreSQL `FROM nexora.delivery` SQL table references (`nexora.delivery` -> `vouchwire.delivery`) because both shared a `.delivery` boundary. | Run post-refactor SQL schema boundary checks (`FROM|INTO|UPDATE|JOIN|TRUNCATE|TABLE|REFERENCES`) separately under Option A schema preservation, and update schema references only in targeted Java/XML tests. |
| NX-LES-004 | 2026-12-14; B3 live Axe walkthrough | `scrollable-region-focusable` (`axe-core`) triggered on `<pre className="payload-pre">` in `InspectorPage` once real truncated payloads overflowed the `420px` height box during live demo inspection (missed when small E2E fixtures fit without scrollbars). | Keep `tabIndex={0}`, `role="region"`, and `aria-label` on scrollable code/payload frames, and run Axe scans on populated overflowing fixtures. |
| NX-LES-005 | 2026-12-14; B4 CI & test classpath audit | Two subtle failure modes caught during B4: (a) concurrent HTTP 410 worker tests asserting `"ENDPOINT_DISABLED_HTTP_410"` on a fixed delivery ID flaked across threads (`containsExactlyInAnyOrder("ENDPOINT_DISABLED_HTTP_410", "ENDPOINT_INACTIVE")`); (b) adding a partial `src/test/resources/application.yml` shadowed `src/main/resources/application.yml` across `@SpringBootTest` suites (`bcrypt-strength=0`). | Assert thread-order-independent multisets on lock-serialized worker races, supply test-only secrets via lowest-precedence `EnvironmentPostProcessor`, and avoid naming test override resources `application.yml`. |

## Inferred risks

| ID | Risk | Failure mechanism | Preventive control |
| --- | --- | --- | --- |
| NX-RSK-001 | Foundation controls mistaken for product security | Health/errors can work while tenant isolation, auth, and SSRF remain absent | Publish explicit deferred-control lists and block tenant/outbound features until their gates pass |
| NX-RSK-002 | Theme contrast drift | A semantic pair passing in Light may fail in Dark or interactive states | Automated ratio checks plus browser inspection in every theme and state |
| NX-RSK-003 | Verification becoming stale after remediation | A later edit can invalidate earlier build/test evidence | Record suite currency and rerun affected checks after final edits |

## Actionable engineering recommendations

| ID | Recommendation | Source |
| --- | --- | --- |
| NX-REC-001 | Preserve one authoritative API error envelope and correlation path; contract-test every failure category | Playbook modules 18–21 |
| NX-REC-002 | Measure performance only with environment, workload, tool, sample size, percentiles, and limitations | Playbook modules 08 and 23 |
| NX-REC-003 | Inspect actual files, command output, and the complete working-tree diff rather than relying on implementation summaries | Playbook modules 01, 09, and 10 |

## Deferred Low findings from the post-Batch-2 audit (catalogued 2026-12-11)

Per the PO directive, the remediation pass fixed every High/Medium-High/Medium audit finding (D-1–D-8 plus the §6 heading-order item) and deferred all Low findings to the Batch 3 backlog. These entries record the deferred findings without fixing them. Evidence line references are to audit baseline commit `3580848`; D-numbers match the audit report and the remediation matrix in `docs/quality/verification.md`.

| ID | Finding (audit reference) | Mechanism and current impact | Revisit trigger |
| --- | --- | --- | --- |
| NX-DEF-001 | Workspace rename check-then-write race (D-9; `WorkspaceService.java`) | **Resolved in B2:** `@Transactional rename` uses single `UPDATE ... RETURNING ...` (`WorkspaceRepository.rename`), returning `404 WORKSPACE_NOT_FOUND` on zero rows rather than silent stale success. | Verified by `OperationsIntegrationIT.viewerReadOnlyAndCrossTenantIsolationAreEnforcedAndDeferredHardeningWorks` (patch after delete -> 404). |
| NX-DEF-002 | Application update can surface unhandled races and 500s (D-10; `ApplicationCatalogService.java`, `ApplicationRepository.java`) | **Resolved in B2:** Single `UPDATE ... RETURNING ...` (`ApplicationRepository.update`), mapping duplicate name/slug constraints to canonical `409` and zero rows to `404`; `delete()` maps historical FK constraint (`DataIntegrityViolationException`) cleanly to `409 APPLICATION_HAS_HISTORY` (and `WorkspaceService.delete()` -> `409 WORKSPACE_HAS_HISTORY`). | Verified by `OperationsIntegrationIT` + `CorePlatformIntegrationIT`. |
| NX-DEF-003 | Per-request session-touch write amplification (D-11; `SessionService` idle path) | **Open (deferred to pre-SLA/load pass):** Every authenticated request updates `last_seen_at`; no correctness impact at local scale. | Before any load/SLA work: throttled touch (`WHERE last_seen < now() - interval '60 seconds'`). |
| NX-DEF-004 | Unbounded session growth (D-12; `SessionService.issue`, `V2__core_platform.sql`) | **Resolved in B2:** `SessionService.issue` locks the `user_account` row, purges up to 250 expired sessions, and caps concurrent active sessions at `10` per user evicting oldest sessions (`ix_user_session_user_recent`, `ix_user_session_expires` in `V9`). | Verified by `OperationsIntegrationIT` (12 sequential logins cap active DB rows at `<= 10`). |
| NX-DEF-005 | Stale product documentation (D-13; `README.md`, `CHANGELOG.md`, `requirements.md`, `overview.md`, `threat-model.md`) | **Resolved in B2:** Reconciled `README.md`, `CHANGELOG.md`, `docs/foundation/requirements.md`, `docs/architecture/overview.md`, `docs/security/threat-model.md`, `ADR-0007`, design inspiration register, and `docs/quality/verification.md` to actual B0.1–B0.4 + B1 + B2 state without production-readiness claims. | Documentation & Git diff inspection in B2 checkpoint. |
| NX-DEF-006 | No route-level error boundary (D-14; `App.tsx`) | **Resolved in B2:** `ErrorBoundary.tsx` wraps protected routes in `App.tsx`, rendering an accessible `role="alert"` fallback with retry and safe Overview return link without leaking component internals. | Verified by `ErrorBoundaryAndModal.test.tsx`. |
| NX-DEF-007 | XSRF cookie `Secure`-flag asymmetry (§4 residual) | **Open (deferred to pre-external deployment):** `CookieCsrfTokenRepository` derives `Secure` from `request.isSecure()`; under TLS termination without forwarded-header trust it would omit `Secure`. Non-secret double-submit token; local HTTP today. | First externally reachable deployment: `setCookieCustomizer` applying configured flag after proxy-header hardening. |
| NX-DEF-008 | Breadcrumbs mislabel non-nav routes (§6; `AppShell.tsx`, `routes.ts`) | **Resolved in B1 checkpoint `a280a2e` & extended in B2:** `routeBreadcrumb()` / `routeTitle()` in `routes.ts` handle `/workspaces/*` and `/workspaces/:workspaceId/applications/:applicationId` (`Applications / Console`). | Verified by `AppShell.test.tsx` and `api.test.ts`. |
| NX-DEF-009 | `localStorage` workspace id survives sign-out (§6; `SessionContext.tsx`) | **Resolved in B2 & updated in B3:** `signOut()` and `reportExpired()` explicitly clear `window.localStorage.removeItem('vouchwire-workspace')` (migrated from `nexora-workspace` in B3). | Verified by `SessionContext.tsx` review + E2E multi-account isolation flows. |
| NX-DEF-010 | Dead `skipLinkTarget` prop (§6; `App.tsx`) | **Resolved in B1 checkpoint `a280a2e`:** Unused `skipLinkTarget` prop removed cleanly from `App.tsx` / `AppShell`. | Verified by strict `tsc -b` + `AppShell.test.tsx`. |
| NX-DEF-011 | No client-side request timeout (§6; `frontend/src/lib/api.ts`) | **Resolved in B2:** `apiFetch` and `fetchReadiness` enforce a `15_000 ms` `AbortController` deadline, surfacing canonical `408 REQUEST_TIMEOUT` (`ApiClientError`) so forms/UI clear busy states cleanly. | Verified by `api.test.ts` (`aborts hung requests with REQUEST_TIMEOUT (NX-DEF-011)`). |
