# Vouchwire Isolated Demo Environment Guide

The demo environment exercises the real Vouchwire API, PostgreSQL schema (`V1`–`V12`), `DeliveryClaimService`, `StandardWebhookSigner`, `RetryPolicy`, `DeliveryWorkerCoordinator`, `OutboundHttpDeliveryExecutor`, and Aurora Instrument web console on a strictly isolated Docker stack (`compose.demo.yaml`).

## Security & Isolation Guarantees

1. **Zero Demo Artifacts in Production Builds:** `demo/` lives completely outside `backend/pom.xml` and `backend/Dockerfile`. Production `vouchwire-api` and `vouchwire-delivery-worker` JARs contain zero demo classes, properties, or credentials.
2. **Fail-Closed Startup Guard (`DemoEnvironmentGuard`):** Seeder, API demo wrapper, and worker demo wrapper refuse to boot unless:
   - `VOUCHWIRE_DEMO_ENABLED=true`
   - `DEMO_USER_PASSWORD` is explicitly provided (`>= 12` chars; zero default password in repo)
   - Target PostgreSQL `current_database()` ends with `_demo` (and is neither `vouchwire` nor `nexora`).
3. **Egress Isolation (`demo-internal` network):** `demo-receiver` (mock HTTPS server with runtime-generated ephemeral self-signed SAN cert for `receiver.vouchwire.test`) and `delivery-worker` run inside Docker `internal: true` networking — zero packets can reach external public internet addresses.
4. **No Global SSRF/TLS Bypass:** Only the single demo alias `receiver.vouchwire.test` pins to `demo-receiver` inside `demo/runtime`; loopback (`127.0.0.1`), IMDS (`169.254.169.254`), HTTP URLs, and arbitrary domains continue triggering real SSRF rejections (`ENDPOINT_URL_BLOCKED`).

## Starting the Demo Stack

1. Copy `.env.demo.example` to `.env.demo` (ignored by Git):
   ```bash
   cp .env.demo.example .env.demo
   ```
2. Set strong local-only values in `.env.demo` for `DEMO_POSTGRES_PASSWORD`, `DEMO_USER_PASSWORD` (min 12 chars), and a base64 32-byte `DEMO_SECRET_ENCRYPTION_KEY` (for example `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` for local use only).
3. Start the isolated demo environment:
   ```bash
   docker compose -f compose.demo.yaml --env-file .env.demo up -d --build
   ```
4. Open **<http://localhost:5175>**.

## Synthetic Accounts & Organization

Organization: **Meridian Commerce Sandbox** (`meridian-commerce-sandbox`)
Isolated cross-tenant control workspace: **Private Ledger Corp** (`private-ledger-corp`)

All demo accounts share the explicit `DEMO_USER_PASSWORD` you configured in `.env.demo`:

| Username | Display Name | Workspace & Role | Intended Walkthrough Focus |
| --- | --- | --- | --- |
| `demo_owner` | Elena Vance | Meridian Commerce Sandbox — `OWNER` | Full admin: create/rotate/revoke API keys (`vwk_live_*`), endpoints, subscriptions, secrets, member roles, recovery, audit history |
| `demo_maintainer` | Marcus Chen | Meridian Commerce Sandbox — `MAINTAINER` | Operations & endpoint management; retry/replay/secret rotation permitted; API key management & member administration blocked (`403 WORKSPACE_OWNER_REQUIRED`) |
| `demo_viewer` | Priya Nair | Meridian Commerce Sandbox — `VIEWER` | Read-only triage: view Console, Inspector, payloads, attempts, lineage, and audit history; all mutations hidden in UI and rejected server-side (`403 WORKSPACE_ROLE_INSUFFICIENT`) |
| `isolated_owner` | David Okafor | Private Ledger Corp — `OWNER` | Cross-tenant isolation verification: sees only `Treasury Core`; any access to Meridian resources returns `403`/`404` non-disclosure |

## Deterministic Scenarios (`Meridian Commerce Sandbox`)

Seeded deterministically across **Billing Engine** (`billing-engine`) and **Identity Webhooks** (`identity-webhooks`):

1. **Successful Delivery (`invoice.paid` -> `Billing Primary Receiver`):** `SUCCEEDED` on attempt 1/8 (`HTTP 200`, `38 ms`). Primary endpoint carries one retired (`v1`) and two coexisting active rotated secrets (`v2` + `v3`) until retired.
2. **Transient HTTP 503 & 429 Recovery (`subscription.renewed` -> `Flaky Ledger Sync`):** Chronological 3-attempt recovery (`503 -> 429 -> 200 SUCCEEDED`). Also live-tested when events route to `https://receiver.vouchwire.test/hooks/flaky`.
3. **Lease Expiry, Abandoned Lease & Fenced `LATE_SEND` (`invoice.payment_failed`):** Claim `v1` (`CLAIM_RESULT`, `ABANDONED`, `LATE_SEND` HTTP 504 ignored after reaper fence) + Claim `v2` (`SUCCEEDED`), demonstrating `V7` coexistence.
4. **Multi-Step Replay Lineage (`payout.settled`: `D0 -> D1 -> D2`):** `D0` (`FAILED HTTP 500`) -> `D1` (`FAILED HTTP 502`) -> `D2` (`SUCCEEDED HTTP 200`). Interactive `ReplayLineageGraph` nodes navigate directly across the lineage.
5. **Expired Retry Horizon (`ledger.archived`):** `26h`-old event with immutable `24h` `retry_horizon_at` (`FAILED`, `RETRY_HORIZON_EXHAUSTED`); retry and replay blocked (`EXPIRED` badge, backend `409`).
6. **Live `Retry now` Execution (`settlement.delayed` -> `Billing Primary Receiver`):** `PENDING` with `next_attempt_at` scheduled `+4h` ahead. Clicking **Retry now** wakes the real `delivery-worker`, signs via `StandardWebhookSigner`, posts over HTTPS TLS to `demo-receiver /hooks/ok`, and marks `SUCCEEDED`.
7. **Bounded Batch Replay Candidates (`charge.disputed`):** Two `FAILED` (`HTTP 503`) deliveries eligible for bounded batch replay (`POST .../endpoints/{id}/deliveries/replay`) -> live worker re-delivers both.
8. **HTTP 410 Auto-Disable (`invoice.legacy_sync` -> `Legacy Billing Callback` + `Decommissioning Hook`):** Shows seeded `DISABLED (HTTP_410)` with `SYSTEM` audit event, plus active `Decommissioning Hook` pointing at `/hooks/gone` for live trigger testing.
9. **SSRF Security Disablement (`audit.ssrf_probe` -> `Unverified Metadata Mirror`):** Pointing to `https://169.254.169.254/latest/meta-data` (`DISABLED (SECURITY)`). Clicking **Revalidate & Activate** fails SSRF validation cleanly with `400 ENDPOINT_URL_BLOCKED`.
10. **Truncated, Binary & Purged Payloads (`Identity Webhooks` -> `Identity Event Sink`):**
    - `snapshot.large_export` (`72 KiB` JSON -> `64 KiB` bounded preview with `TRUNCATED` indicator & focusable `<pre>` region)
    - `archive.bundle_exported` (`application/octet-stream` binary bytes -> safe binary omitted notice)
    - `compliance.erased` (`payload_purged_at` set -> explicit retention purge notice & replay lock).

## Resetting or Stopping the Demo Stack

Reset receiver capture state and rebuild deterministic PostgreSQL seed rows idempotently (`DEMO_POSTGRES_DB` must end in `_demo`):

```bash
# Linux / macOS / cross-platform Node:
node scripts/demo-reset.mjs .env.demo

# Windows PowerShell:
powershell -ExecutionPolicy Bypass -File scripts/demo-reset.ps1 -EnvFile .env.demo
```

Stop and delete demo volumes cleanly when finished:

```bash
docker compose -f compose.demo.yaml --env-file .env.demo down -v
```
