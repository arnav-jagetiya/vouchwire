# Vouchwire documentation

Project documents implement Engineering Playbook v1.1.0 requirements without duplicating the Playbook's general standards. Historical NEXORA references are preserved in prior commit history, `ADR-0001`–`ADR-0007`, and the internal `nexora` PostgreSQL schema per [ADR-0008](architecture/adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md).

| Document | Purpose |
| --- | --- |
| [Canonical Playbook source](governance/playbook-source.md) | Exact inspected version/source and conformance qualifications. |
| [Requirements and planning](foundation/requirements.md) | Tier 3 justification, scope, acceptance criteria, risks, milestones, and completion definition. |
| [Three-level architecture](architecture/overview.md) | Conceptual, logical, and physical boundaries and actual runtime behavior. |
| [ADRs](architecture/adr/README.md) | Canonical decision records with alternatives, trade-offs, evidence, and revisit triggers. |
| [Threat model](security/threat-model.md) | Tenant, SSRF, credential, proxy, secret, and deployment security gates. |
| [Getting started](development/getting-started.md) | Configuration, startup, shutdown, verification, and troubleshooting. |
| [Isolated demo environment](development/demo-guide.md) | Guarded *Meridian Commerce Sandbox*, demo accounts, scenarios, and reset controls. |
| [GitHub repository rename checklist](development/github-repository-rename-checklist.md) | Completed record of renaming `arnav-jagetiya/nexora` to `arnav-jagetiya/vouchwire`. |
| [Performance budgets](quality/performance-budget.md) | Contextual targets and mandatory measurement context; not fabricated results. |
| [Verification record](quality/verification.md) | Exact commands, results, failures, skipped checks, and unverified areas. |
| [Production deployment runbook](operations/production-deployment-runbook.md) | Single-host hardened Linux Compose deployment (`compose.prod.yaml`). |
| [Egress firewall & DNS contract](operations/egress-firewall.md) | `DOCKER-USER` IPv4/IPv6 worker egress filtering and explicit Netty DNS contract. |
| [Incident & rollback runbook](operations/incident-and-rollback-runbook.md) | Alert triage, egress troubleshooting, application rollback, and key-ring rotation. |
| [Backup & recovery runbook](operations/backup-and-recovery-runbook.md) | Dual-artifact PostgreSQL + `EncryptionKeyRing` backup, off-host sync, and restore drill. |

Project living registers:

- [External resource discovery/provenance](../assets/external-resource-register.md)
- [Engineering lessons and anti-patterns](../assets/engineering-lessons-register.md)
