# Vouchwire Incident & Rollback Runbook

## 1. Alert Response (`infra/observability/alerts.yml`)

| Alert | Probable Cause | Immediate Triage |
| --- | --- | --- |
| `VouchwireApiDown` | `api` container crash, OOM, DB unreachable, or failed Flyway migration | Inspect `docker compose -f compose.prod.yaml logs --tail=200 api`; check `postgres` health. |
| `VouchwireWorkerDown` | `delivery-worker` process stopped or `:8081` ops server unreachable | Inspect `docker compose -f compose.prod.yaml logs --tail=200 delivery-worker`. |
| `VouchwireWorkerStalled` | Worker running, but dispatcher loop (`lastPollEpochMillis`) stalled > 60s | Check DB lock contention (`pg_stat_activity`), thread dump, or restart `delivery-worker`. |
| `VouchwirePendingQueueBacklog` | Pending deliveries > 500 for 5m; slow/down downstream endpoints or worker capacity | Check `vouchwire_worker_deliveries_total{outcome!="SUCCESS"}` and oldest pending age. |
| `VouchwireOldestPendingHigh` | Oldest pending delivery > 300s; stalled worker or head-of-line retry backlog | Verify `delivery-worker` `/healthz/ready` and active leases in PostgreSQL. |
| `VouchwireHigh5xxRate` | API returning > 2% HTTP 5xx over 5m | Inspect `api` logs for unhandled exceptions or DB pool exhaustion. |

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

## 4. Key Rotation Emergency

- **JWT Signing Secret (`JWT_SECRET`):** Update `.env.prod` and recreate `api` (`up -d --no-deps api`). Existing sessions are invalidated cleanly.
- **Endpoint Secret Encryption Key (`ENDPOINT_SECRET_ENCRYPTION_KEY`):** Add the new key version (`v2:...`) while keeping the prior key in `ENDPOINT_SECRET_KEY_RING` so existing encrypted endpoint secrets remain decryptable during rotation.
