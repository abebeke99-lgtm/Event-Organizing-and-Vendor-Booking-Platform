# EventHub Database Structure

## Runtime database

The backend uses PostgreSQL when `DB_DIALECT=postgres`. Runtime connections use
`DATABASE_URL`; `DIRECT_URL` is used by migration tooling where a direct
connection is required. The repository's Neon environment loader validates an
isolated test database before test-mode database access.

## Database locations

- `backend/src/db.js`: runtime database adapter and dialect selection.
- `backend/src/postgresDb.js`: PostgreSQL query and transaction helpers.
- `backend/src/postgresPool.js`: pooled PostgreSQL connection.
- `backend/src/lib/postgresSchema.js`: schema validation helpers.
- `backend/src/lib/postgresMigrate.js`: migration runner.
- `backend/src/database/migrations/`: 86 tracked SQL migration files and one
  JavaScript migration file.
- `backend/src/database/rollback/`: targeted rollback SQL.
- `scripts/database/migrate.js`: database migration command.
- `scripts/database/check-db.js`: read-only PostgreSQL connection/schema check.

Run the read-only database check from the repository root with
`npm run db:check`. Review and verify the target environment before running any
migration or seed command.

## Domain coverage

The migrations cover authentication, roles and permissions, users, vendors,
services, categories, events, bookings, quotations, payments, refunds, reviews,
complaints, notifications, audit logs, social auth, password reset, dashboard
indexes, and profile fields.

## Safety

All tracked migrations and the targeted rollback file were preserved during
the structure cleanup. No migration was applied and no database records or
schema objects were changed.
