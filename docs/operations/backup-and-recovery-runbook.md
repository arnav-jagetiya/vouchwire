# Vouchwire Backup & Recovery Runbook

This runbook defines Vouchwire's single-host **dual-artifact backup and recovery** procedure (`ADR-0013`, `GATE-BACKUP-DRILL`).

## 1. Recovery Objectives (Unestablished Targets)

- **RPO Target:** `<= 24 hours` (daily automated `vouchwire-backup.timer` + remote off-host replication).
- **RTO Target:** `< 1 hour` (remote retrieval + clean PostgreSQL 17 restore + key-ring restore + secret-decryption verification).

> [!IMPORTANT]
> `24-hour RPO` and `< 1-hour RTO` remain **unestablished engineering targets** until automated `systemd` timer execution, real remote off-host retrieval (`OFFHOST_REMOTE_TARGET`), and representative-scale recovery measurements are completed on Linux (`M9-C`). Local 1-row Docker drills (`2s`) validate script mechanics only.

## 2. Dual-Artifact Recovery Model

Restoring PostgreSQL alone is **insufficient**: `nexora.endpoint_secret` rows are encrypted with AES-256-GCM keys from `B0_SECRET_ENCRYPTION_KEY` / `B0_SECRET_ENCRYPTION_KEYS` (`ADR-0010`).

Every backup bundle (`infra/backup/vouchwire-backup.sh`) therefore pairs:
1. `vouchwire-db-<timestamp>.dump` (`pg_dump -Fc` custom-format archive).
2. `vouchwire-keyring-<timestamp>.env.enc` (AES-256-CBC PBKDF2-encrypted key-ring bundle).
3. `SHA256SUMS` and `metadata.json`.

> [!CAUTION]
> Store `VOUCHWIRE_BACKUP_PASSPHRASE` in a separate password manager / KMS secret store—never on the same host or bucket as the backup bundles.

## 3. Automated Daily Backup & Failure Monitoring

Install the `systemd` service and timer on the Linux host:

```bash
sudo cp /opt/vouchwire/infra/backup/vouchwire-backup.service /etc/systemd/system/
sudo cp /opt/vouchwire/infra/backup/vouchwire-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vouchwire-backup.timer
```

Configure `/opt/vouchwire/.env.backup` (`chmod 600`) with `VOUCHWIRE_BACKUP_PASSPHRASE` and `OFFHOST_REMOTE_TARGET` (e.g., `backup@offhost.example.com:/srv/backups/vouchwire` over SSH `BatchMode=yes`). `vouchwire-backup.sh` writes `vouchwire_backup_last_exit_code` and `vouchwire_backup_last_success_timestamp_seconds` to `BACKUP_METRICS_FILE`; scrape that directory via `node_exporter --collector.textfile.directory` on `api-ops-net` so `VouchwireBackupFailed` and `VouchwireBackupStale` in `infra/observability/alerts.yml` fire on failure or missed 24h windows.

## 4. Clean Restore & Secret-Decryption Verification

1. Retrieve the latest bundle from off-host storage (`OFFHOST_SYNC_DIR/<timestamp>`).
2. Start a clean PostgreSQL 17 instance (`postgres:17-alpine`) with the `nexora` schema initialized or target database created.
3. Run `infra/backup/vouchwire-restore-verify.sh <bundle-dir>` to verify `SHA256SUMS`, decrypt the key ring, execute `pg_restore`, and confirm `flyway_schema_history` (`V1`–`V14`).
4. Start `vouchwire-api` against the restored PostgreSQL database with the restored key ring and run `vouchwire.secrets.reencrypt.mode=DRY_RUN` (or `EndpointSecretReencryptionService`) to prove every `nexora.endpoint_secret` row decrypts cleanly without error.
