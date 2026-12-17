# Encryption Key Ring Rotation & Trusted-Proxy Runbook

This runbook documents the zero-downtime encryption key-ring upgrade sequence (`EncryptionKeyRing` + `EndpointSecretReencryptionService`) and reverse-proxy ingress settings ([ADR-0010](../architecture/adr/ADR-0010-tenant-lifecycle-key-ring-and-proxy-hardening.md)).

## 1. Zero-Downtime Key Rotation (`v1 -> v2` and Old Key Retirement)

### Configuration Keys (`api` and `delivery-worker`)
- `B0_SECRET_ENCRYPTION_KEY`: legacy single Base64 32-byte key (implicitly mapped to version `1`).
- `B0_SECRET_ENCRYPTION_KEYS`: comma-separated `<version>=<base64>` (or `<version>:<base64>`) entries (e.g., `1=...,2=...`).
- `B0_SECRET_ACTIVE_KEY_VERSION`: active encryption key version written by `SecretCipher.seal()` (default `1`).
- `B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS`: `false` (default, emits startup warning if retired rows reference missing key versions) or `true` (fail fast).

### Rolling Deployment Sequence
1. **Generate `v2` key:** `openssl rand -base64 32` (32 raw bytes, Base64-encoded). Never commit or log key material.
2. **Phase 1 — Distribute decryption capability first:** Set `B0_SECRET_ENCRYPTION_KEYS="1=<v1_b64>,2=<v2_b64>"` and keep `B0_SECRET_ACTIVE_KEY_VERSION=1` across **all** `delivery-worker` and `api` instances. Roll instances so every node can decrypt `v2` before any `v2` ciphertext is written.
3. **Phase 2 — Activate `v2` for writes:** Set `B0_SECRET_ACTIVE_KEY_VERSION=2` on `api` and `delivery-worker` and roll. New endpoints and rotated secrets immediately persist `encryption_key_version = 2`.
4. **Phase 3 — Dry-run candidate count:** Run the re-encryption utility in non-mutating dry-run mode:
   `--vouchwire.secrets.reencrypt.mode=DRY_RUN --vouchwire.secrets.reencrypt.include-retired=true`
   Confirm scanned endpoints and candidate secret counts without modifying rows.
5. **Phase 4 — Execute bounded re-encryption:** Run:
   `--vouchwire.secrets.reencrypt.mode=EXECUTE --vouchwire.secrets.reencrypt.batch-size=100 --vouchwire.secrets.reencrypt.include-retired=true`
   Re-encryption locks each endpoint (`endpoint FOR UPDATE -> endpoint_secret ORDER BY id FOR UPDATE`), preserves `key_version`, `created_at`, `retired_at`, and webhook HMAC outputs identically, uses fresh 12-byte GCM nonces, is idempotent/restartable (`WHERE encryption_key_version <> activeVersion`), and writes per-workspace `SYSTEM` `audit_event` rows (`endpoint_secret.reencrypted`).
6. **Phase 5 — Verify zero dependencies on `v1`:**
   Confirm `SELECT count(*) FROM nexora.endpoint_secret WHERE encryption_key_version = 1` returns `0`.
7. **Phase 6 — Retire `v1`:** Remove `1=<v1_b64>` from `B0_SECRET_ENCRYPTION_KEYS` and unset legacy `B0_SECRET_ENCRYPTION_KEY` (setting `B0_SECRET_ENCRYPTION_KEYS="2=<v2_b64>"`). Startup validation confirms zero active/retired rows rely on `v1`.

## 2. Reverse-Proxy & TLS Offload Hardening (`NX-DEF-007`)

- Keep `server.forward-headers-strategy: none`; `TrustedProxyFilter` is the sole forwarded-header parser.
- **Defaults (`PROXY_TRUSTED_CIDRS=""`, `PROXY_ALLOWED_HOSTS=""`):**
  - Forwarded headers from untrusted peers are ignored and stripped downstream.
  - Even from trusted peers, empty `PROXY_ALLOWED_HOSTS` ignores `Forwarded host=` / `X-Forwarded-Host` while still enforcing strict syntax validation on `Host`.
- **Configuring behind Nginx / ingress / load balancer:**
  - Set `PROXY_TRUSTED_CIDRS` to only the explicit ingress/proxy IP addresses or narrow subnets (never broad RFC1918 ranges blindly).
  - Set `PROXY_ALLOWED_HOSTS` to the canonical public hostname(s) (e.g., `app.example.com`).
  - Keep `AUTH_COOKIE_SECURE=true` so both `vouchwire_session` and `XSRF-TOKEN` emit `Secure` even over plain-HTTP backend proxy hops.
