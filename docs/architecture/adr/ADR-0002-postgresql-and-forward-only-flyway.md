# ADR-0002: Use PostgreSQL with forward-only Flyway migrations

- **ADR ID:** ADR-0002
- **Date:** 2026-12-09
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner, through approved NEXORA Foundation v1.0
- **Reviewers:** Product Owner (baseline approval); independent Tier 3 implementation review pending

## 1. Context

Delivery state, immutable attempt evidence, retries, and replay require a durable system of record. Initial cross-process claiming must be correct without unnecessary infrastructure. Schema evolution must be reproducible and verifiable against actual database behavior.

## 2. Decision

Use PostgreSQL as the system of record and initial work coordinator. Manage product objects in the `nexora` schema through versioned Flyway SQL. Package one authoritative migration source into API and worker artifacts. Never edit applied migrations; use forward/compensating migrations. Verify migrations against real PostgreSQL, not an in-memory substitute.

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **PostgreSQL + Flyway (Chosen)** | Relational authority and explicit versioned SQL | ACID transactions, constraints, row locks, mature migrations | Coordination capacity is finite; migration/lock design requires care |
| **ORM-generated schema** | Generate DDL from persistence mappings | Rapid early prototyping | Opaque diffs and weaker review of constraints/data evolution; unsuitable for immutable delivery records |
| **In-memory database verification** | Use a lightweight test database | Fast tests | Does not prove PostgreSQL locking, DDL, types, or Flyway compatibility |
| **Separate broker as initial authority** | Put work coordination in Kafka/RabbitMQ | Specialized high-scale messaging | Duplicate state/infrastructure and operational cost before a demonstrated requirement |

## 4. Consequences & Trade-Offs

- **Positive:** Constraints and transactions can protect tenant and delivery invariants; migration history is auditable; local/CI use the same engine.
- **Negative:** Integration tests require Docker; schema changes can lock tables; cross-version API/worker compatibility needs expand/contract planning.
- **Security/integrity/scale:** Every future tenant-owned table must carry tenant scope and suitable constraints. Append-only records require database enforcement. PostgreSQL connection pools and locks need bounded timeouts and measurement before scaling.

## 5. Evidence & Provenance

- Approved Foundation v1.0 specifies PostgreSQL and Flyway.
- Engineering Playbook v1.1.0 modules 06, 18, and 23 require versioned migrations, authoritative integrity, and real-boundary verification.
- Batch 1 migration/integration evidence is recorded in `docs/quality/verification.md` after execution; no result is presumed here.

## 6. Revisit Triggers

Revisit coordination if measured lock contention, claim latency, or storage saturation persists after query/pool/schema remediation. Revisit migration tooling only for a demonstrated limitation that Flyway cannot safely express; applied history remains immutable.
