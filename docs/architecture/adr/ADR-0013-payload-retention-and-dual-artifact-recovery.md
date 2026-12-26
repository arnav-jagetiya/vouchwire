# ADR-0013: Scheduled payload retention purge and dual-artifact PostgreSQL + key-ring recovery

- **ADR ID:** ADR-0013
- **Date:** 2026-12-24
- **Status:** Accepted
- **Project Tier:** Tier 3 — Enterprise-Grade
- **Decision Owner(s):** Product Owner (M9-A/M9-B BUILD authorization, 2026-12-24)
- **Related ADRs:** [ADR-0002](ADR-0002-postgresql-and-forward-only-flyway.md), [ADR-0007](ADR-0007-operations-console-replay-lineage-and-shared-ssrf.md), [ADR-0010](ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md)

## 1. Context

`nexora.event` (`V5`) stores raw outbound webhook payloads (`payload bytea`) alongside `payload_purged_at timestamptz` and `ck_event_payload_present (payload IS NOT NULL OR payload_purged_at IS NOT NULL)`. Without scheduled retention enforcement (`GATE-PAYLOAD-RETENTION`), payload storage grows unboundedly. Additionally, because `nexora.endpoint_secret` rows are sealed with AES-256-GCM keys (`B0_SECRET_ENCRYPTION_KEY` / `B0_SECRET_ENCRYPTION_KEYS`, `ADR-0010`), restoring a PostgreSQL backup without the corresponding encryption key ring renders endpoint signing secrets permanently undecryptable (`GATE-BACKUP-DRILL`).

## 2. Decision

1. **Opt-In Bounded Payload Retention (`V14` + `PayloadRetentionService`):**
   - Add forward-only Flyway migration `V14__payload_retention_index.sql` creating partial index `ix_event_unpurged_received ON nexora.event (received_at) WHERE payload_purged_at IS NULL`.
   - Default `vouchwire.retention.enabled=false` across **all** profiles (including `application-prod.yml`) so production retention never activates automatically without explicit operator opt-in (`PAYLOAD_RETENTION_ENABLED=true`).
   - Default retention window is `90` days from `event.received_at` (`PAYLOAD_RETENTION_DAYS=90`, validated `>= 1`), executed in bounded per-transaction batches (`PAYLOAD_RETENTION_BATCH_SIZE=500`, validated `1..5000`) using `FOR UPDATE OF e SKIP LOCKED`.
   - Eligibility requires **all** of: `e.payload_purged_at IS NULL`, `e.received_at < clock_timestamp() - make_interval(days => :days)`, `e.retry_horizon_at <= clock_timestamp()`, and `NOT EXISTS` of any `nexora.delivery` row for that event in `PENDING` or `IN_FLIGHT` status.
   - Purging sets `payload = NULL` and `payload_purged_at = clock_timestamp()`, preserving `event` metadata (`payload_size_bytes`, `payload_sha256`, `received_at`, `retry_horizon_at`), `delivery`, `delivery_attempt`, and `audit_event` lineage.
   - `OperationsService.retryDelivery`, `replayDelivery`, `replayEndpointFailures`, and `OutboundHttpDeliveryExecutor` all fail closed on purged payloads (`409 PAYLOAD_PURGED` / terminal `PAYLOAD_PURGED`).
   - Expose operational visibility via Micrometer metrics (`vouchwire_retention_purged_events_total`, `vouchwire_retention_runs_total`, `vouchwire_retention_last_run_timestamp_seconds`) and structured logs.
2. **Dual-Artifact Backup & Recovery (`RPO <= 24h`, `RTO < 1h` targets):**
   - Treat PostgreSQL `pg_dump -Fc` backups and the AES-256-GCM key ring (`B0_SECRET_ENCRYPTION_KEY*`) as a **paired dual-artifact recovery unit** (`infra/backup/vouchwire-backup.sh`, `infra/backup/vouchwire-restore-verify.sh`).
   - Encrypt recoverable key-ring material separately (`openssl enc -aes-256-cbc -pbkdf2` with an independent passphrase / off-host secret store) alongside SHA-256 checksums, rather than relying on manifests or checksums alone.
   - Validate recoverability via timed clean PostgreSQL 17 restore drills verifying `V1`–`V14` migrations and `EncryptionKeyRing` decryption of `nexora.endpoint_secret`.

## 3. Alternatives Considered

| Option | Summary | Why Not Chosen |
| :--- | :--- | :--- |
| **Auto-enable retention in `application-prod.yml`** | Purge >90d payloads automatically on startup | Violates PO safety condition: operators must explicitly opt in before destructive payload deletion runs. |
| **Delete entire `event` / `delivery` rows** | Cascade-delete old events | Destroys immutable `delivery_attempt` and `audit_event` evidence required by Tier 3 ("Know what happened"). |
| **Backup PostgreSQL only (with key checksums)** | Store only key SHA-256 hashes in backup | Cannot decrypt `nexora.endpoint_secret` after host loss; key material itself must be recoverable. |

## 4. Consequences & Trade-Offs

- **Positive:** Bounded payload storage, preserved forensic/audit history, deadlock-free `event`-only locking, and verified end-to-end recoverability of encrypted secrets.
- **Negative:** Requires operators to manage backup encryption passphrase separately from backup storage and opt in explicitly via `PAYLOAD_RETENTION_ENABLED=true`.

## 5. Evidence & Provenance

- Verified by `V14` migration, `PayloadRetentionServiceTest`, `PayloadRetentionIntegrationIT` (concurrent worker claims, retries, replay, and idempotency on PostgreSQL 17), and timed restore drill evidence in [verification.md](../../quality/verification.md).

## 6. Revisit Triggers

Revisit if single-host `pg_dump -Fc` restore times approach the `1h` RTO budget (triggering migration to `pg_basebackup` + WAL archiving), or if per-workspace configurable retention SLAs are introduced.
