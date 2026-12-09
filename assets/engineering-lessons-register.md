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
