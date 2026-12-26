# Vouchwire Incident & Rollback Runbook

## 1. Alert Response (`infra/observability/alerts.yml`)

| Alert | Probable Cause | Immediate Triage |
| --- | --- | --- |
| `VouchwireApiDown` | `api` container crash, OOM, DB unreachable, or failed Flyway migration | Inspect `docker compose -f compose.prod.yaml logs --tail=200 api`; check `postgres` health. |
| `VouchwireWorkerDown` | `delivery-worker` process stopped or `:8081` ops server unreachable | Inspect `docker compose -f compose.prod.yaml logs --tail=200 delivery-worker`. |
| `WorkerHeartbeatStale` | Worker running, but dispatcher loop (`vouchwire_worker_heartbeat_timestamp_seconds`) stale > 60s | Check DB lock contention (`pg_stat_activity`), thread dump, or restart `delivery-worker`. |
| `OldestPendingLagHigh` | Oldest overdue `PENDING` delivery (`vouchwire_oldest_pending_age_seconds`) > 120s for 5m | Verify `delivery-worker` `/healthz/ready`, active leases in PostgreSQL, and downstream endpoint health. |
| `ApiErrorRateHigh` | API returning > 1% HTTP 5xx over 5m | Inspect `api` logs for unhandled exceptions or DB pool exhaustion. |
| `SsrfBlockedSpike` | > 10 outbound delivery attempts blocked by SSRF policy in 5m (`vouchwire_worker_ssrf_blocked_total`) | Inspect worker logs and `audit_event` for `SECURITY` endpoint disables; verify `VOUCHWIRE_PUBLIC_DNS_SERVERS` and egress rules. |
| `PayloadRetentionRunFailed` | Enabled retention job failed (`vouchwire_retention_enabled == 1`) | Inspect `api` logs for PostgreSQL lock/timeout errors; verify `V14` index and DB health. |
| `PayloadRetentionStale` | Enabled retention job has not completed in > 2h | Verify `PAYLOAD_RETENTION_ENABLED=true`, `api` container health, and scheduler thread logs. |
| `VouchwireBackupFailed` | Scheduled `vouchwire-backup.service` exited non-zero | Inspect `journalctl -u vouchwire-backup.service`; verify disk space, DB readiness, `VOUCHWIRE_BACKUP_PASSPHRASE`, and remote off-host connectivity. |
| `VouchwireBackupStale` | > 26h since last successful backup (24h RPO + 2h grace) | Check `systemctl status vouchwire-backup.timer` and run manual backup verification immediately. |

## 2. Egress Firewall / DNS Troubleshooting

- **Symptom:** All webhook deliveries fail with DNS timeout or `UnknownHostException`.
  1. Confirm `VOUCHWIRE_PUBLIC_DNS_SERVERS` (and optional `VOUCHWIRE_PRIVATE_DNS_SERVERS`) is set in `.env.prod`.
  2. Re-apply firewall rules so `DOCKER-USER` matches `.env.prod`:
     ```bash
     set -a; source /opt/vouchwire/.env.prod; set +a
     sudo -E /opt/vouchwire/infra/firewall/vouchwire-egress.sh apply
     ```
- **Symptom:** Emergency rollback of worker egress rules (temporarily removes `VOUCHWIRE-WORKER-EGRESS`/`INGRESS` without flushing `DOCKER-USER`):
  ```bash
  sudo /opt/vouchwire/infra/firewall/vouchwire-egress.sh --remove
  ```
  > Re-apply as soon as triage completes; never leave `delivery-worker` without host egress filtering in production.

## 3. Application Rollback Procedure

> **Database Rule:** Never run destructive database resets or `flyway clean` in production.

1. **Take a pre-rollback PostgreSQL backup:**
   ```bash
   docker compose -f compose.prod.yaml --env-file .env.prod exec -T postgres \
     pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "/opt/vouchwire/backups/pre-rollback-$(date -u +%Y%m%dT%H%M%SZ).dump"
   ```
2. **Revert to the previous known-good Git commit / image tag:**
   ```bash
   git checkout <previous-known-good-tag-or-sha>
   docker compose -f compose.prod.yaml --env-file .env.prod build api delivery-worker frontend
   docker compose -f compose.prod.yaml --env-file .env.prod up -d api delivery-worker frontend
   ```
3. **Re-verify** `/actuator/health/readiness`, `delivery-worker` `/healthz/ready`, and `vouchwire-egress.sh apply`.

## 4. Session Invalidation & Key Rotation Emergency

- **Browser Sessions (`ADR-0005`):** Vouchwire uses PostgreSQL-backed `HttpOnly` cookie sessions (`nexora.user_session`), not JWTs. To revoke all active sessions in an emergency, truncate/delete from `nexora.user_session` inside PostgreSQL.
- **Endpoint Secret Encryption Key Ring (`B0_SECRET_ENCRYPTION_KEY` / `B0_SECRET_ENCRYPTION_KEYS`):** Add the new key version (`2:<base64-32-byte-aes256-key>`) to `B0_SECRET_ENCRYPTION_KEYS`, set `B0_SECRET_ACTIVE_KEY_VERSION=2`, and keep `1:<prior-key>` in `B0_SECRET_ENCRYPTION_KEYS` with `B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS=true` so existing encrypted `nexora.endpoint_secret` rows remain decryptable during rotation (see [key-rotation-runbook.md](../development/key-rotation-runbook.md)).
