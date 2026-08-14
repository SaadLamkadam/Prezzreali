#!/usr/bin/env bash
# MongoDB backup: mongodump → gzip → Backblaze B2
# Supports both local mongo (docker) and MongoDB Atlas (mongodb+srv://) URIs.
# Keeps 7 days of remote backups; older files are pruned automatically.
#
# Required env vars (set in Railway or .env.production):
#   MONGODB_URI                 — full connection string (preferred)
#   OR: MONGODB_USER + MONGODB_PASSWORD + MONGODB_HOST + MONGODB_PORT
#   MONGODB_DB                  — default: malta-price-compare
#   BACKUP_B2_BUCKET            — B2 bucket name
#   BACKUP_B2_KEY_ID            — B2 application key ID
#   BACKUP_B2_APP_KEY           — B2 application key
#   BACKUP_DRY_RUN              — set to "true" to log without uploading
#
# On every run (success or failure) the script writes a document to the
# backup_runs collection. cronHealthCheck monitors backup_runs and emails
# ops if no successful backup lands within 26 hours.

set -euo pipefail

TIMESTAMP=$(date -u +%Y%m%d-%H%M%S)
ARCHIVE_NAME="mpc-${TIMESTAMP}.gz"
TMP_FILE="/tmp/${ARCHIVE_NAME}"
MONGO_DB="${MONGODB_DB:-malta-price-compare}"
EXIT_CODE=0

log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*"; }

# Build the connection URI — prefer MONGODB_URI if set (Atlas uses mongodb+srv://)
if [ -n "${MONGODB_URI:-}" ]; then
  MONGO_URI="${MONGODB_URI}"
else
  MONGO_HOST="${MONGODB_HOST:-mongo}"
  MONGO_PORT="${MONGODB_PORT:-27017}"
  MONGO_USER="${MONGODB_USER:-admin}"
  MONGO_PASS="${MONGODB_PASSWORD}"
  MONGO_URI="mongodb://${MONGO_USER}:${MONGO_PASS}@${MONGO_HOST}:${MONGO_PORT}/?authSource=admin"
fi

# Write a backup_runs document so cronHealthCheck can monitor backup health
# independently of whether ops are watching the container logs.
write_backup_run() {
  local status="$1"
  local reason="${2:-}"
  local size_bytes="${3:-0}"
  mongosh "${MONGO_URI}" --quiet --eval "
    db.getSiblingDB('${MONGO_DB}').backup_runs.insertOne({
      name: 'daily-backup',
      status: '${status}',
      finishedAt: new Date(),
      archiveName: '${ARCHIVE_NAME}',
      sizeBytes: ${size_bytes},
      reason: '${reason}'
    })
  " || log "WARN: backup_runs write failed (non-fatal)"
}

# EXIT trap: on non-zero exit, write a failure record and log clearly so the
# cron log file (/var/log/mpc-backup.log) contains a scannable BACKUP FAILED line.
on_exit() {
  EXIT_CODE=$?
  if [ "${EXIT_CODE}" -ne 0 ]; then
    log "BACKUP FAILED with exit code ${EXIT_CODE} — archive=${ARCHIVE_NAME}"
    write_backup_run "failed" "exit_code=${EXIT_CODE}"
    rm -f "${TMP_FILE}"
  fi
}
trap 'on_exit' EXIT

log "Starting backup: ${ARCHIVE_NAME}"

mongodump \
  --uri="${MONGO_URI}" \
  --db="${MONGO_DB}" \
  --archive \
  --gzip \
  > "${TMP_FILE}"

SIZE_HUMAN=$(du -sh "${TMP_FILE}" | cut -f1)
SIZE_BYTES=$(stat -c%s "${TMP_FILE}" 2>/dev/null || stat -f%z "${TMP_FILE}" 2>/dev/null || echo 0)
log "Archive created: ${TMP_FILE} (${SIZE_HUMAN})"

if [ "${BACKUP_DRY_RUN:-false}" = "true" ]; then
  log "DRY_RUN: would upload ${ARCHIVE_NAME} to b2:${BACKUP_B2_BUCKET:-<unset>}/backups/"
  rm -f "${TMP_FILE}"
  write_backup_run "success" "dry_run" "${SIZE_BYTES}"
  log "Backup complete (dry run)"
  exit 0
fi

export RCLONE_CONFIG_B2_TYPE=b2
export RCLONE_CONFIG_B2_ACCOUNT="${BACKUP_B2_KEY_ID}"
export RCLONE_CONFIG_B2_KEY="${BACKUP_B2_APP_KEY}"

rclone copy "${TMP_FILE}" "b2:${BACKUP_B2_BUCKET}/backups/"
log "Uploaded ${ARCHIVE_NAME} to b2:${BACKUP_B2_BUCKET}/backups/"

rm -f "${TMP_FILE}"

rclone delete "b2:${BACKUP_B2_BUCKET}/backups/" --min-age 7d
log "Pruned backups older than 7 days"

write_backup_run "success" "" "${SIZE_BYTES}"
log "Backup complete"
