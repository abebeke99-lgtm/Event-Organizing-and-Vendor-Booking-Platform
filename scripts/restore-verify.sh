#!/usr/bin/env sh
# NEVER RUN AGAINST PRODUCTION
# Restores a logical dump into an empty target and prints basic row counts.

set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <dump-file> <temporary-restore-database-url>" >&2
  exit 2
fi

DUMP_FILE=$1
RESTORE_DATABASE_URL=$2

pg_restore --list "$DUMP_FILE" >/tmp/eventhub-pg-restore-list.txt
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname "$RESTORE_DATABASE_URL" "$DUMP_FILE"

psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c \
  "SELECT (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM vendor_profiles) AS vendor_profiles,
          (SELECT COUNT(*) FROM events) AS events,
          (SELECT COUNT(*) FROM bookings) AS bookings,
          (SELECT COUNT(*) FROM payments) AS payments;"
