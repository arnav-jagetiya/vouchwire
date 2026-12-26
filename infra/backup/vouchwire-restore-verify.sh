#!/usr/bin/env bash
set -euo pipefail

# Vouchwire Dual-Artifact Restore & Verification Drill Script (M9-B / GATE-BACKUP-DRILL)
# Usage:
#   VOUCHWIRE_BACKUP_PASSPHRASE=... POSTGRES_CONTAINER=... POSTGRES_USER=... POSTGRES_DB=... \
#     ./vouchwire-restore-verify.sh <bundle-dir-or-remote-rsync-target>
#
# Optional:
#   OFFHOST_SSH_KEY              SSH private key path when <bundle> is a remote rsync target (user@host:/path/ts)
#   VERIFY_API_JAR               Optional path to vouchwire-api.jar to run DRY_RUN endpoint_secret decryption check
#   VERIFY_JDBC_URL              JDBC URL for VERIFY_API_JAR (e.g., jdbc:postgresql://127.0.0.1:15434/nexora)
#   VERIFY_DB_PASSWORD           DB password for VERIFY_API_JAR

umask 077

SOURCE_ARG="${1:-}"
[[ -n "${SOURCE_ARG}" ]] || {
  printf 'Usage: %s <bundle-dir-or-remote-rsync-target>\n' "$0" >&2
  exit 1
}

die() {
  printf '[vouchwire-restore] ERROR: %s\n' "$*" >&2
  exit 1
}

command -v openssl >/dev/null 2>&1 || die "openssl is required"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum is required"
[[ -n "${VOUCHWIRE_BACKUP_PASSPHRASE:-}" ]] || die "VOUCHWIRE_BACKUP_PASSPHRASE must be set"
[[ -n "${POSTGRES_CONTAINER:-}" ]] || die "POSTGRES_CONTAINER must be set"
[[ -n "${POSTGRES_USER:-}" && -n "${POSTGRES_DB:-}" ]] || die "POSTGRES_USER and POSTGRES_DB must be set"

START_EPOCH="$(date +%s)"
STAGED_DIR=""
RESTORED_ENV=""
cleanup() {
  if [[ -n "${RESTORED_ENV}" && -f "${RESTORED_ENV}" ]]; then
    rm -f "${RESTORED_ENV}"
  fi
  if [[ -n "${STAGED_DIR}" && -d "${STAGED_DIR}" ]]; then
    rm -rf "${STAGED_DIR}"
  fi
}
trap cleanup EXIT

if [[ -d "${SOURCE_ARG}" ]]; then
  BUNDLE_DIR="${SOURCE_ARG}"
else
  command -v rsync >/dev/null 2>&1 || die "rsync is required to retrieve remote bundle ${SOURCE_ARG}"
  STAGED_DIR="$(mktemp -d)"
  SSH_CMD="ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
  if [[ -n "${OFFHOST_SSH_KEY:-}" ]]; then
    [[ -f "${OFFHOST_SSH_KEY}" ]] || die "OFFHOST_SSH_KEY not found: ${OFFHOST_SSH_KEY}"
    SSH_CMD="${SSH_CMD} -i ${OFFHOST_SSH_KEY}"
  fi
  rsync -az --protect-args -e "${SSH_CMD}" "${SOURCE_ARG%/}/" "${STAGED_DIR}/"
  BUNDLE_DIR="${STAGED_DIR}"
fi

# 1. Integrity verification
(
  cd "${BUNDLE_DIR}"
  sha256sum -c SHA256SUMS
)

DB_DUMP="$(find "${BUNDLE_DIR}" -maxdepth 1 -name 'vouchwire-db-*.dump' | head -n 1)"
KEY_ENC="$(find "${BUNDLE_DIR}" -maxdepth 1 -name 'vouchwire-keyring-*.env.enc' | head -n 1)"
[[ -f "${DB_DUMP}" && -f "${KEY_ENC}" ]] || die "Missing dump or encrypted keyring in ${BUNDLE_DIR}"

# 2. Decrypt key ring
RESTORED_ENV="$(mktemp)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
  -in "${KEY_ENC}" \
  -out "${RESTORED_ENV}" \
  -pass env:VOUCHWIRE_BACKUP_PASSPHRASE

set -a
# shellcheck disable=SC1090
source "${RESTORED_ENV}"
set +a
if [[ -z "${B0_SECRET_ENCRYPTION_KEY:-}" && -z "${B0_SECRET_ENCRYPTION_KEYS:-}" ]]; then
  die "Decrypted key-ring bundle contains no encryption keys"
fi

# 3. Clean PostgreSQL restore
docker exec -i "${POSTGRES_CONTAINER}" pg_restore \
  -U "${POSTGRES_USER}" \
  -d "${POSTGRES_DB}" \
  --clean --if-exists --no-owner --no-privileges < "${DB_DUMP}"

# 4. Schema & row count verification
FAILED_MIGRATIONS="$(docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc \
  "SELECT count(*) FROM nexora.flyway_schema_history WHERE success = false;")"
[[ "${FAILED_MIGRATIONS}" == "0" ]] || die "Found ${FAILED_MIGRATIONS} failed Flyway migrations"

LATEST_VERSION="$(docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc \
  "SELECT version FROM nexora.flyway_schema_history WHERE success = true AND version IS NOT NULL ORDER BY installed_rank DESC LIMIT 1;")"

SECRET_COUNT="$(docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc \
  "SELECT count(*) FROM nexora.endpoint_secret;")"

# 5. Optional live API DRY_RUN secret-decryption check
if [[ -n "${VERIFY_API_JAR:-}" ]]; then
  [[ -f "${VERIFY_API_JAR}" ]] || die "VERIFY_API_JAR not found: ${VERIFY_API_JAR}"
  [[ -n "${VERIFY_JDBC_URL:-}" && -n "${VERIFY_DB_PASSWORD:-}" ]] || die "VERIFY_JDBC_URL and VERIFY_DB_PASSWORD are required with VERIFY_API_JAR"
  JAVA_BIN="${JAVA_BIN:-java}"
  PROBE_PORT="${VERIFY_PROBE_PORT:-18099}"
  PROBE_LOG="$(mktemp)"
  NEXT_VER="$(( ${B0_SECRET_ACTIVE_KEY_VERSION:-1} + 1 ))"
  PROBE_V2_KEY="$(openssl rand -base64 32)"
  BASE_KEYS="${B0_SECRET_ENCRYPTION_KEYS:-1:${B0_SECRET_ENCRYPTION_KEY}}"
  "${JAVA_BIN}" -jar "${VERIFY_API_JAR}" \
    --spring.profiles.active=local \
    --server.port="${PROBE_PORT}" \
    --spring.datasource.url="${VERIFY_JDBC_URL}" \
    --spring.datasource.username="${POSTGRES_USER}" \
    --spring.datasource.password="${VERIFY_DB_PASSWORD}" \
    --vouchwire.b0.secrets.encryption-key="${B0_SECRET_ENCRYPTION_KEY}" \
    --vouchwire.b0.secrets.keys-encoded="${BASE_KEYS},${NEXT_VER}:${PROBE_V2_KEY}" \
    --vouchwire.b0.secrets.active-key-version="${NEXT_VER}" \
    --vouchwire.b0.secrets.fail-on-missing-retired-keys="${B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS:-true}" \
    --vouchwire.secrets.reencrypt.mode=DRY_RUN \
    --vouchwire.secrets.reencrypt.from-version="${B0_SECRET_ACTIVE_KEY_VERSION:-1}" \
    > "${PROBE_LOG}" 2>&1 &
  PROBE_PID=$!
  for _ in $(seq 1 45); do
    if grep -q "endpoint_secret.reencryption.completed" "${PROBE_LOG}" 2>/dev/null; then
      break
    fi
    sleep 1
  done
  kill "${PROBE_PID}" >/dev/null 2>&1 || true
  wait "${PROBE_PID}" 2>/dev/null || true
  grep -q "endpoint_secret.reencryption.completed" "${PROBE_LOG}" || {
    cat "${PROBE_LOG}" >&2
    rm -f "${PROBE_LOG}"
    die "Endpoint secret DRY_RUN decryption verification failed"
  }
  rm -f "${PROBE_LOG}"
fi

END_EPOCH="$(date +%s)"
ELAPSED=$((END_EPOCH - START_EPOCH))

printf '[vouchwire-restore] PASS: latest_migration=%s endpoint_secrets=%s elapsed_seconds=%s\n' \
  "${LATEST_VERSION}" "${SECRET_COUNT}" "${ELAPSED}"
