# ADR-0001: Adopt a modular monolith with an independent delivery worker

- **ADR ID:** ADR-0001
- **Date:** 2026-12-09
- **Status:** Accepted
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner, through approved NEXORA Foundation v1.0
- **Reviewers:** Product Owner (baseline approval); independent Tier 3 implementation review pending

## 1. Context

NEXORA needs consistent event/delivery state and explicit domain ownership without unnecessary distributed-system overhead. Outbound delivery has a different runtime and scaling profile from the API. Batch 1 must establish both process shells without implementing the delivery engine.

## 2. Decision

Use a Java 21 Spring Boot modular monolith API and independently executable delivery worker in one Maven reactor. Conceptually separate identity/access, intake, endpoint policy, orchestration, evidence, recovery, and query responsibilities. Logically direct transport → application → domain ← adapters. Physically build two artifacts and use PostgreSQL for initial coordination. The Batch 1 worker has no delivery behavior.

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **Modular API + worker (Chosen)** | One transactional system of record, two executable runtimes | Clear ownership, simple local topology, independent worker lifecycle | Internal monolith boundaries require discipline; shared schema compatibility is required |
| **Microservices** | Separate networked domain services | Independent deployment and fault isolation per service | Premature network, observability, deployment, and consistency cost without measured demand |
| **Single API process only** | Run API and future delivery in one process | Simplest initial artifact | Couples web and delivery lifecycles/resource profiles; violates approved Foundation |
| **Broker-centered services** | Coordinate separate workers through Kafka or similar | Durable streaming ecosystem and high-scale options | Additional infrastructure and operational burden is unjustified for initial coordination |

## 4. Consequences & Trade-Offs

- **Positive:** Transactions remain local to PostgreSQL; onboarding and CI stay comprehensible; worker can later scale independently.
- **Negative:** Shared database becomes a coordination bottleneck under sufficient load; monolith package rules need review; two artifacts require migration compatibility.
- **Security/integrity/scale:** No network trust boundary is added inside the domain model. Future worker claims must use database concurrency controls and tenant-scoped queries. Multi-replica schedules require database coordination, not process-local locks.

## 5. Evidence & Provenance

- Approved NEXORA Foundation v1.0 and Batch 1 brief explicitly require this topology.
- Engineering Playbook v1.1.0 modules 01, 02, 06, and 08 favor modular monoliths and measured scaling.
- No throughput benchmark has been run; this is a risk/complexity decision, not a performance claim.

## 6. Revisit Triggers

Revisit through a superseding ADR if measured PostgreSQL coordination saturation cannot be fixed at the data layer, worker/API scaling requirements diverge materially, independent ownership creates conflicting release trains, or a demonstrated throughput/durability requirement justifies a broker.
