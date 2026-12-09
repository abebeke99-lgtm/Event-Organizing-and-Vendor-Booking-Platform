# Restore backups safely

This project has no restore-to-production operation. Backups must be restored only into a separate target.

## Approach A: Neon branch

1. In the Neon console, confirm the verified `eventhub-backup-*` branch.
2. Create a new branch from that backup branch for inspection.
3. Use the new branch's connection string only in a temporary application or psql session.
4. Run row-count and smoke checks.
5. Manually change the production hosting environment's database connection string only after verification.

Never delete or rename the source production branch as part of this procedure.

## Approach B: encrypted pg_dump

Download the encrypted object through the administrator-only, short-lived URL. Restore only into an empty database:

```sh
createdb eventhub_restore_verify
pg_restore --list backup.dump
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname "$RESTORE_DATABASE_URL" backup.dump
psql "$RESTORE_DATABASE_URL" -c "SELECT COUNT(*) FROM users;"
```

Always verify that `RESTORE_DATABASE_URL` points to an explicitly named test database or temporary Neon branch. Never run a restore command against the production database.
