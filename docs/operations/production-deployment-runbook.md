# Vouchwire Production Deployment Runbook

This runbook covers single-host hardened Linux VM/VPS deployment using `compose.prod.yaml`.

## 1. Host Prerequisites

- Hardened Linux host with Docker Engine + Docker Compose v2 (`iptables` / `iptables-nft` backend with `DOCKER-USER` chain).
- `systemd` enabled if persisting `infra/firewall/vouchwire-egress-fw.service`.
- TLS-terminating reverse proxy (e.g., Caddy or Nginx on host) forwarding HTTPS `:443` to `127.0.0.1:80` (or configured `VOUCHWIRE_EDGE_PORT`) with `X-Forwarded-Proto: https`.
- Host firewall (`ufw` / `nftables`) permitting only SSH (restricted) and HTTPS (`443`), with PostgreSQL (`5432`) and ops (`8081`) never exposed publicly.

## 2. Environment Preparation

1. Copy `.env.prod.example` to `/opt/vouchwire/.env.prod` with `chmod 600`.
2. Populate all required secrets and config values (never reuse dev defaults):
   - `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`
   - `B0_SECRET_ENCRYPTION_KEY` (Base64 32-byte AES-256 key for version 1) and/or `B0_SECRET_ENCRYPTION_KEYS` (`1:<base64>,2:<base64>`), `B0_SECRET_ACTIVE_KEY_VERSION`, `B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS=true`
   - `AUTH_COOKIE_SECURE=true`
   - `PROXY_TRUSTED_CIDRS` and `PROXY_ALLOWED_HOSTS` (matching your external TLS reverse proxy and canonical hostname)
   - `VOUCHWIRE_PUBLIC_DNS_SERVERS` (e.g., `1.1.1.1,9.9.9.9`)
   - Optional `VOUCHWIRE_PRIVATE_DNS_SERVERS` (leave empty unless an internal resolver is explicitly authorized)
   - Optional `PAYLOAD_RETENTION_ENABLED=false` (explicit opt-in required; set `true` with `PAYLOAD_RETENTION_DAYS=90` only when retention scheduling is authorized)

## 3. Build, Migrate, and Start

```bash
cd /opt/vouchwire

# Validate Compose configuration
docker compose -f compose.prod.yaml --env-file .env.prod config --quiet

# Build application images
docker compose -f compose.prod.yaml --env-file .env.prod build

# Start PostgreSQL first and verify health
docker compose -f compose.prod.yaml --env-file .env.prod up -d postgres
docker compose -f compose.prod.yaml --env-file .env.prod ps postgres

# Start API, delivery-worker, frontend, and prometheus
docker compose -f compose.prod.yaml --env-file .env.prod up -d
```

Flyway migrations (`V1`–`V14`) execute automatically on `api` startup before `api` becomes ready.

## 4. Install Worker Egress Firewall

Immediately after `worker-egress-net` is created, apply and persist the `DOCKER-USER` firewall as documented in [egress-firewall.md](egress-firewall.md):

```bash
set -a; source /opt/vouchwire/.env.prod; set +a
sudo -E /opt/vouchwire/infra/firewall/vouchwire-egress.sh apply
sudo cp /opt/vouchwire/infra/firewall/vouchwire-egress-fw.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vouchwire-egress-fw.service
```

## 5. Post-Deploy Verification

1. **Container health:** `docker compose -f compose.prod.yaml --env-file .env.prod ps` — all 5 services (`postgres`, `api`, `delivery-worker`, `frontend`, `prometheus`) must report `healthy` / `running`.
2. **Public Nginx lockdown check:**
   - `curl -fsS https://<domain>/healthz` returns `200` (`ok`).
   - `curl -fsS https://<domain>/api/v1/auth/csrf` returns `200` JSON with `Secure` `XSRF-TOKEN` cookie.
   - `curl -fsS https://<domain>/actuator/prometheus` never returns Prometheus metrics (returns SPA HTML or `404`/`403`; Actuator is isolated on `:8081` `api-ops-net`).
3. **Internal ops & Prometheus check:**
   - `docker compose -f compose.prod.yaml exec prometheus wget -qO- http://api:8081/actuator/prometheus | head -n 5`
   - `docker compose -f compose.prod.yaml exec prometheus wget -qO- http://delivery-worker:8081/healthz/ready`
4. **Network isolation check:** Confirm `delivery-worker` cannot reach `api:8080` or `api:8081`.
5. **Egress firewall check:** Confirm `delivery-worker` cannot reach `169.254.169.254`, `10.0.0.1`, or port `80` externally, while public HTTPS (`443`) webhook delivery succeeds.
