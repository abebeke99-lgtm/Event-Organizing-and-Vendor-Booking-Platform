# PostgreSQL Query Inventory Report

## Status: Not complete (updated 2026-11-26)

The current generated inventory contains 1,444 backend database `query`/`execute` call sites across 131 JavaScript files under `backend/src` and `backend/scripts`. It excludes tests and SQL statements embedded in migration files.

| Classification | Count |
|---|---:|
| `CERTIFIED` by isolated-Neon call-site evidence | 17 |
| `NEEDS_FIX` compatibility marker detected | 582 |
| `UNVERIFIED` insufficient execution evidence | 827 |
| `EXEMPT` database infrastructure | 18 |

The detailed source path, function, line, SQL classification, binding details, and evidence fields are in the [generated inventory](./POSTGRESQL_QUERY_CONVERSION_INVENTORY_CURRENT.csv).

`NEEDS_FIX` consists of 545 question-mark compatibility markers and 37 explicit MySQL syntax markers. These are static flags, not proof that each call site is reachable or independently broken. `UNVERIFIED` rows lack current query-specific isolated-Neon evidence; this includes operational scripts such as `seed.js`, whose database execution was not run. No status was promoted solely because a similarly named test exists or because SQL appears PostgreSQL-compatible.

`NEEDS_FIX` and `UNVERIFIED` rows remain unresolved pending call-site review and appropriate execution evidence. The inventory is not a completion certificate; the active API paths, transaction behavior, authorization, error handling, and query semantics still require verification. The isolated Neon full migration check is also blocked by unapplied migration 032, whose duplicate-phone guard found existing staging data conflicts.
