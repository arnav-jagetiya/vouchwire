#!/usr/bin/env bash
set -euo pipefail

# Vouchwire Dual-Artifact Backup Script (M9-B / GATE-BACKUP-DRILL)
# Produces a paired, checksummed backup bundle containing:
#   1. PostgreSQL custom-format dump (pg_dump -Fc)
#   2. AES-256-CBC (PBKDF2) encrypted EncryptionKeyRing env bundle
#
# Required environment:
#   VOUCHWIRE_BACKUP_PASSPHRASE  Passphrase for encrypting key-ring material (stored off-backup)
#   ENV_FILE                     Path to .env.prod (default: /opt/vouchwire/.env.prod)
#   BACKUP_ROOT                  Local backup root (default: /opt/vouchwire/backups)
# Optional:
#   COMPOSE_FILE                 Default: /opt/vouchwire/compose.prod.yaml
#   POSTGRES_CONTAINER           Optional direct container name override
#   OFFHOST_REMOTE_TARGET        Remote SSH/rsync destination (e.g., backup@host:/srv/backups/vouchwire)
#   OFFHOST_SSH_KEY              Optional SSH private key path for BatchMode rsync
#   OFFHOST_SYNC_DIR             Optional mounted off-host directory (use OFFHOST_REMOTE_TARGET for true remote transfer)
#   BACKUP_METRICS_FILE          Optional Prometheus textfile collector path (.prom)
#   BACKUP_RETENTION_DAYS        Local backup retention in days (default: 14)

umask 077

ENV_FILE="${ENV_FILE:-/opt/vouchwire/.env.prod}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/vouchwire/backups}"
COMPOSE_FILE="${COMPOSE_FILE:-/opt/vouchwire/compose.prod.yaml}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_METRICS_FILE="${BACKUP_METRICS_FILE:-/var/lib/node_exporter/textfile_collector/vouchwire_backup.prom}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BUNDLE_DIR="${BACKUP_ROOT}/${TIMESTAMP}"
TMP_KEY_FILE=""
BACKUP_SUCCEEDED=0

die() {
  printf '[vouchwire-backup] ERROR: %s\n' "$*" >&2
  exit 1
}

write_metrics() {
  local exit_code="$1"
  local metrics_dir
  metrics_dir="$(dirname "${BACKUP_METRICS_FILE}")"
  if [[ -d "${metrics_dir}" && -w "${metrics_dir}" ]]; then
    local tmp_prom
    tmp_prom="$(mktemp "${metrics_dir}/.vouchwire_backup.XXXXXX")"
    {
      printf '# HELP vouchwire_backup_last_exit_code Exit code of the most recent backup run (0 = success).\n'
      printf '# TYPE vouchwire_backup_last_exit_code gauge\n'
      printf 'vouchwire_backup_last_exit_code %d\n' "${exit_code}"
      if [[ "${exit_code}" -eq 0 ]]; then
        printf '# HELP vouchwire_backup_last_success_timestamp_seconds Unix timestamp of last successful backup.\n'
        printf '# TYPE vouchwire_backup_last_success_timestamp_seconds gauge\n'
        printf 'vouchwire_backup_last_success_timestamp_seconds %d\n' "$(date +%s)"
      fi
    } > "${tmp_prom}"
    chmod 0644 "${tmp_prom}"
    mv "${tmp_prom}" "${BACKUP_METRICS_FILE}"
  fi
}

cleanup() {
  local rc=$?
  if [[ -n "${TMP_KEY_FILE}" && -f "${TMP_KEY_FILE}" ]]; then
    rm -f "${TMP_KEY_FILE}"
  fi
  if [[ "${BACKUP_SUCCEEDED}" -eq 1 ]]; then
    write_metrics 0
  else
    write_metrics "${rc:-1}"
  fi
}
trap cleanup EXIT

command -v openssl >/dev/null 2>&1 || die "openssl is required"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum is required"
[[ -n "${VOUCHWIRE_BACKUP_PASSPHRASE:-}" ]] || die "VOUCHWIRE_BACKUP_PASSPHRASE must be set"
[[ -f "${ENV_FILE}" ]] || die "Environment file not found: ${ENV_FILE}"

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

[[ -n "${POSTGRES_USER:-}" && -n "${POSTGRES_DB:-}" ]] || die "POSTGRES_USER and POSTGRES_DB must be set in ${ENV_FILE}"
if [[ -z "${B0_SECRET_ENCRYPTION_KEY:-}" && -z "${B0_SECRET_ENCRYPTION_KEYS:-}" ]]; then
  die "At least one of B0_SECRET_ENCRYPTION_KEY or B0_SECRET_ENCRYPTION_KEYS must be set"
fi

mkdir -p "${BUNDLE_DIR}"
chmod 700 "${BUNDLE_DIR}"

DB_DUMP_FILE="vouchwire-db-${TIMESTAMP}.dump"
KEY_ENC_FILE="vouchwire-keyring-${TIMESTAMP}.env.enc"
TMP_KEY_FILE="$(mktemp "${BUNDLE_DIR}/.keyring.XXXXXX")"

# 1. PostgreSQL dump
if [[ -n "${POSTGRES_CONTAINER:-}" ]]; then
  docker exec "${POSTGRES_CONTAINER}" pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc --no-owner --no-privileges > "${BUNDLE_DIR}/${DB_DUMP_FILE}"
else
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
    pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc --no-owner --no-privileges > "${BUNDLE_DIR}/${DB_DUMP_FILE}"
fi

[[ -s "${BUNDLE_DIR}/${DB_DUMP_FILE}" ]] || die "Database dump is empty"

# 2. Encrypted EncryptionKeyRing bundle (actual recoverable key material)
{
  printf 'B0_SECRET_ENCRYPTION_KEY=%s\n' "${B0_SECRET_ENCRYPTION_KEY:-}"
  printf 'B0_SECRET_ENCRYPTION_KEYS=%s\n' "${B0_SECRET_ENCRYPTION_KEYS:-}"
  printf 'B0_SECRET_ACTIVE_KEY_VERSION=%s\n' "${B0_SECRET_ACTIVE_KEY_VERSION:-1}"
  printf 'B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS=%s\n' "${B0_SECRET_FAIL_ON_MISSING_RETIRED_KEYS:-true}"
} > "${TMP_KEY_FILE}"

openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt \
  -in "${TMP_KEY_FILE}" \
  -out "${BUNDLE_DIR}/${KEY_ENC_FILE}" \
  -pass env:VOUCHWIRE_BACKUP_PASSPHRASE
rm -f "${TMP_KEY_FILE}"
TMP_KEY_FILE=""

# 3. Checksums & non-secret metadata
(
  cd "${BUNDLE_DIR}"
  sha256sum "${DB_DUMP_FILE}" "${KEY_ENC_FILE}" > SHA256SUMS
)

cat > "${BUNDLE_DIR}/metadata.json" <<EOF
{
  "timestampUtc": "${TIMESTAMP}",
  "databaseDump": "${DB_DUMP_FILE}",
  "encryptedKeyRing": "${KEY_ENC_FILE}",
  "activeKeyVersion": "${B0_SECRET_ACTIVE_KEY_VERSION:-1}",
  "rpoTargetHours": 24,
  "rtoTargetMinutes": 60
}
EOF

# 4. Off-host replication (remote SSH/rsync preferred; optional mounted directory)
if [[ -n "${OFFHOST_REMOTE_TARGET:-}" ]]; then
  command -v rsync >/dev/null 2>&1 || die "rsync is required for OFFHOST_REMOTE_TARGET"
  SSH_CMD="ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
  if [[ -n "${OFFHOST_SSH_KEY:-}" ]]; then
    [[ -f "${OFFHOST_SSH_KEY}" ]] || die "OFFHOST_SSH_KEY not found: ${OFFHOST_SSH_KEY}"
    SSH_CMD="${SSH_CMD} -i ${OFFHOST_SSH_KEY}"
  fi
  rsync -az --protect-args -e "${SSH_CMD}" "${BUNDLE_DIR}/" "${OFFHOST_REMOTE_TARGET}/${TIMESTAMP}/"
  printf '[vouchwire-backup] Replicated bundle to remote off-host target: %s/%s\n' "${OFFHOST_REMOTE_TARGET}" "${TIMESTAMP}"
fi

if [[ -n "${OFFHOST_SYNC_DIR:-}" ]]; then
  mkdir -p "${OFFHOST_SYNC_DIR}/${TIMESTAMP}"
  cp -a "${BUNDLE_DIR}/." "${OFFHOST_SYNC_DIR}/${TIMESTAMP}/"
  printf '[vouchwire-backup] Synced bundle to directory: %s/%s\n' "${OFFHOST_SYNC_DIR}" "${TIMESTAMP}"
fi

# 5. Local retention pruning
if [[ "${BACKUP_RETENTION_DAYS}" =~ ^[0-9]+$ ]] && (( BACKUP_RETENTION_DAYS > 0 )); then
  find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime "+${BACKUP_RETENTION_DAYS}" -exec rm -rf {} +
fi

BACKUP_SUCCEEDED=1
printf '[vouchwire-backup] Backup completed: %s\n' "${BUNDLE_DIR}"
