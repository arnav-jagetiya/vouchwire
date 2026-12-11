# NEXORA engineering lessons and anti-patterns register

Entries preserve the canonical distinction between observed evidence, inferred risk, and recommendation. References identify working-tree evidence because Batch 1 has no commits.

## Documented historical incidents / verified evidence

| ID | Date and reference | Summary and qualifications | Preventive control |
| --- | --- | --- | --- |
| NX-LES-001 | 2026-12-09; uncommitted working tree | Provisional governance was drafted before the canonical Playbook archive was accessible. It was not claimed as Playbook-compliant and was reconciled only after all canonical source was read. | Block canonical governance/implementation until the supplied README, VERSION, modules, assets, and templates can actually be read. |
| NX-LES-002 | 2026-12-09; attachment/filesystem inspection | An attachment link initially had no corresponding ZIP on disk. Filesystem and blob checks established the upload was inaccessible; no source content was inferred. | Verify archive bytes and entry inventory before claiming source inspection. |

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
| NX-DEF-001 | Workspace rename check-then-write race (D-9; `WorkspaceService.java:66-70`) | No transaction: a concurrent workspace delete between the existence/role check and the UPDATE leaves zero rows affected while the endpoint still reports success. Integrity is never broken; the lost update self-heals on retry. | Batch 3 workspace-write work: row-count guard (404 on zero affected) or check+update in one transaction, plus a stubbed-repository test |
| NX-DEF-002 | Application update can surface unhandled races and 500s (D-10; `ApplicationCatalogService.java:47-73`, `ApplicationRepository.java:86-90`) | Update maps only slug unique violations; a concurrent rename taking the other name, or a delete racing an update, can leave a raw `DataIntegrityViolationException` or stale success. | Batch 3 catalog hardening: one guarded `UPDATE` mapping both unique constraints and returning 404 on zero rows; concurrent-update IT asserting canonical 409/404 |
| NX-DEF-003 | Per-request session-touch write amplification (D-11; `SessionService` idle path) | Every authenticated request performs a `last_seen` UPDATE, inflating WAL and contending hot rows as traffic grows. No correctness impact at current local scale. | Before any load/SLA work: throttled touch in the same statement (`WHERE last_seen < now() - interval '60 seconds'`) |
| NX-DEF-004 | Unbounded session growth (D-12; `SessionService.issue`, `V2__core_platform.sql:41-53`) | No cap on concurrent sessions per user; expired rows are purged only lazily during the owner's own verification, so the table grows with churn or abandoned accounts. | Batch 3 session lifecycle: oldest-eviction count cap plus a scheduled/sweeping purge; IT asserting the cap |
| NX-DEF-005 | Stale product documentation (D-13; `README.md:5,56-58`, `CHANGELOG.md`, `docs/foundation/requirements.md:3,63`) | Docs still framed Batch 1 (no Batch 2 features, "tenant authentication … not included"). Partially resolved by this remediation (verification record + runtime/ports sections reconciled); the full Batch 2 requirements/traceability reconciliation remains open. | Batch 3 kickoff docs pass: CHANGELOG Batch 2 entries, README status line, requirements.md FR/AC traceability |
| NX-DEF-006 | No route-level error boundary (D-14; `App.tsx`) | A render crash in any protected page produces a blank SPA with no recovery path. | Batch 3 UI expansion: wrap the protected route content in an error boundary with a retry link |
| NX-DEF-007 | XSRF cookie `Secure`-flag asymmetry (§4 residual) | `CookieCsrfTokenRepository` derives `Secure` from `request.isSecure()`; with `forward-headers-strategy: none` the XSRF cookie loses `Secure` behind TLS offload while the session cookie keeps it. Non-secret token; local-only deployment today. | First externally reachable deployment: `setCookieCustomizer` applying the configured flag |
| NX-DEF-008 | Breadcrumbs mislabel non-nav routes (§6; `AppShell.tsx:18-24`) | `navPathItems` omits `/workspaces`, so the trail falls back to "Architecture" on `/workspaces/*` — wrong labels on the most-used protected pages. | Batch 3 navigation pass: include `/workspaces` in the map; extend the AppShell unit test |
| NX-DEF-009 | `localStorage` workspace id survives sign-out (§6; `SessionContext.tsx:71-87`) | `nexora-workspace` is not cleared on sign-out, so a shared-machine user re-sees the previous tenant's selection. UI only — the API still gates all data. | Batch 3 UX pass: clear on sign-out and on session-expiry handling |
| NX-DEF-010 | Dead `skipLinkTarget` prop (§6; `App.tsx:68`) | Passed to `AppShell` but absent from its props type, so it is silently ignored. | Batch 3 navigation pass: remove the prop or wire it to the skip-link target |
| NX-DEF-011 | No client-side request timeout (§6; `frontend/src/lib/api.ts`) | A hung fetch leaves `aria-busy` spinning indefinitely; no user-visible recovery. | Batch 3 API-client work: `AbortSignal.timeout` plus a canonical client-timeout error mapping |
