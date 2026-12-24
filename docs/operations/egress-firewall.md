# Vouchwire Worker Egress Firewall & DNS Contract

This document describes the production host firewall and DNS enforcement model for the Vouchwire `delivery-worker` service (`compose.prod.yaml`).

## 1. Architecture Overview

`compose.prod.yaml` isolates `api` and `delivery-worker` across six Docker networks with zero shared networks between them:

- `edge-net`: `frontend` <-> `api`
- `api-db-net` (`internal: true`): `api` <-> `postgres`
- `worker-db-net` (`internal: true`): `delivery-worker` <-> `postgres`
- `api-ops-net` (`internal: true`): `prometheus` <-> `api` (`:8081`)
- `worker-ops-net` (`internal: true`): `prometheus` <-> `delivery-worker` (`:8081`)
- `worker-egress-net`: `delivery-worker` external webhook delivery path

`infra/firewall/vouchwire-egress.sh` governs **only** packets traversing the `worker-egress-net` Linux bridge (`br-<network-id-prefix>`) via Docker's `DOCKER-USER` chain in both `iptables` (IPv4) and `ip6tables` (IPv6). It never flushes `DOCKER-USER`.

## 2. Directional `DOCKER-USER` Policy

### Outbound (`VOUCHWIRE-WORKER-EGRESS`, `-i <bridge>`)

There is **no** generic `ESTABLISHED,RELATED` return rule on outbound worker egress. Every outbound packet is evaluated in order:

1. **Explicit Private DNS Resolvers (`VOUCHWIRE_PRIVATE_DNS_SERVERS`)**: Allow UDP/TCP port `53` only to explicitly authorized private resolver IPs (if configured).
2. **Prohibited Destinations (`DROP`)**:
   - All IANA special-purpose IPv4 and IPv6 CIDRs where `Globally Reachable != True` (matching `IpAddressPolicy` / bundled IANA CSVs, verified by `EgressFirewallIanaParityTest`).
   - Conservative exclusions (`192.0.0.0/24`, `192.31.196.0/24`, `192.52.193.0/24`, `192.175.48.0/24`, `2001::/23`, `2002::/16`, `2620:4f:8000::/48`, `64:ff9b::/96`, `3fff::/20`).
   - Multicast (`224.0.0.0/4`, `ff00::/8`) and cloud IPv6 metadata (`fd00:ec2::254/128`).
   - All discovered Docker bridge subnets.
3. **Explicit Public DNS Resolvers (`VOUCHWIRE_PUBLIC_DNS_SERVERS`)**: Allow UDP/TCP port `53` only to configured public resolver IPs.
4. **Public HTTPS**: Allow TCP port `443` to remaining globally reachable destinations.
5. **Default Deny**: `DROP` all remaining outbound traffic (HTTP `80`, SSH `22`, arbitrary ports, ICMP, etc.).

### Inbound (`VOUCHWIRE-WORKER-INGRESS`, `-o <bridge>`)

1. **Drop Prohibited Sources**: `DROP` any packet sourced from the prohibited CIDR list.
2. **Return Traffic**: `ACCEPT` `conntrack --ctstate ESTABLISHED,RELATED` for worker-initiated outbound flows.
3. **Default Deny**: `DROP` unsolicited inbound traffic into `worker-egress-net`.

## 3. Dual-Layer DNS Contract

- **Internal Docker Service Discovery**: Docker embedded DNS (`127.0.0.11`) resolves internal container names such as `postgres` on `worker-db-net`.
- **External Webhook Resolution**: `NettyBoundedDnsResolver` uses `DeliveryHttpProperties.explicitDnsServerProvider()` configured from:
  - `VOUCHWIRE_PUBLIC_DNS_SERVERS` -> `vouchwire.delivery.http.public-dns-servers`
  - `VOUCHWIRE_PRIVATE_DNS_SERVERS` -> `vouchwire.delivery.http.private-dns-servers`
  - `vouchwire.delivery.http.require-explicit-dns-servers: true` (in `application-prod.yml`, fail-closed at startup if both lists are empty).

Keep `.env.prod` DNS variables synchronized with `infra/firewall/vouchwire-egress.sh` so the worker's Netty resolver and `DOCKER-USER` allowlist always match.

## 4. Installation, Verification, and Removal

> Run these commands **only** on the hardened production Linux host as `root`, never on a developer workstation.

```bash
# 1. Start the Compose stack so worker-egress-net exists
docker compose -f compose.prod.yaml --env-file .env.prod up -d

# 2. Apply firewall rules
set -a; source .env.prod; set +a
sudo -E /opt/vouchwire/infra/firewall/vouchwire-egress.sh apply

# 3. Install and enable systemd persistence across reboots
sudo cp /opt/vouchwire/infra/firewall/vouchwire-egress-fw.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vouchwire-egress-fw.service

# 4. Inspect active chains
sudo iptables -S DOCKER-USER
sudo iptables -S VOUCHWIRE-WORKER-EGRESS
sudo ip6tables -S VOUCHWIRE-WORKER-EGRESS

# 5. Remove rules cleanly (does not flush DOCKER-USER)
sudo /opt/vouchwire/infra/firewall/vouchwire-egress.sh --remove
```
